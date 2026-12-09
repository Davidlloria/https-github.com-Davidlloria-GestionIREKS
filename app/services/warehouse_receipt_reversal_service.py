"""Correct the two premature IGSA receipts without deleting ledger entries."""
from dataclasses import asdict, dataclass
from datetime import date
from hashlib import sha256
import json
from math import isfinite

from sqlalchemy import String, cast, func
from sqlalchemy.orm import aliased
from sqlmodel import Session, select

from app.models import Albaran, AlbaranItem, AlmacenMovimiento, Pedido, PedidoFaltante, PedidoFaltanteMovimiento

REVERSAL_PREFIX = "REV-RECEPCION|REF:"
TARGETS = (("3228", "2026090147", 15, 277), ("3293", "2026090155", 26, 524))


def has_receipt_reversal():
    reversal = aliased(AlmacenMovimiento)
    original = AlmacenMovimiento
    return select(reversal.id).where(
        reversal.pedido_albaran_numero == REVERSAL_PREFIX + cast(original.id, String),
        reversal.albaran_item_id == original.albaran_item_id,
        reversal.almacen_id == original.almacen_id,
        reversal.articulo_id == original.articulo_id,
        reversal.pedido_numero == original.pedido_numero,
        reversal.articulo_lote == original.articulo_lote,
        reversal.articulo_caducidad.is_not_distinct_from(original.articulo_caducidad),
        reversal.cantidad == -original.cantidad,
    ).exists()


@dataclass
class ReversalLine:
    pedido: str
    albaran: str
    linea_id: str
    movimiento_id: int
    almacen: str
    articulo: str
    referencia: str
    lote: str
    caducidad: date | None
    fecha_original: date
    envases: float
    saldo_lote_antes: float
    saldo_lote_despues: float
    saldo_articulo_antes: float
    saldo_articulo_despues: float


class WarehouseReceiptReversalService:
    def __init__(self, engine):
        self.engine = engine

    def preview(self) -> dict:
        with Session(self.engine) as session:
            session.connection().exec_driver_sql("BEGIN")
            rows = self._plan(session)
            return self._report(rows)

    def apply(self, expected_fingerprint: str) -> int:
        with Session(self.engine) as session:
            session.connection().exec_driver_sql("BEGIN IMMEDIATE")
            rows = self._plan(session)
            if not rows:
                return 0
            if self._report(rows)["huella"] != expected_fingerprint:
                raise ValueError("La vista previa ha cambiado. Genera y revisa otra antes de aplicar.")
            trigger = session.connection().exec_driver_sql(
                "SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='trg_almacen_stock_insert'"
            ).first()
            if trigger is None:
                raise ValueError("La sincronización de stock de la base no está activa.")
            for row in rows:
                item = session.get(AlbaranItem, row.linea_id)
                item.recepcion_fisica_pendiente = True
                session.add(item)
                session.add(AlmacenMovimiento(
                    almacen_id=row.almacen, articulo_id=row.articulo, pedido_numero=row.pedido,
                    pedido_albaran_numero=f"{REVERSAL_PREFIX}{row.movimiento_id}",
                    articulo_lote=row.lote, articulo_caducidad=row.caducidad,
                    fecha_pedido=date.today(), cantidad=-row.envases, albaran_item_id=row.linea_id,
                ))
            session.commit()
            return len(rows)

    @staticmethod
    def _report(rows: list[ReversalLine]) -> dict:
        payload = {
            "motivo": "Entrada contabilizada antes de la llegada física",
            "movimientos": [asdict(row) for row in rows],
            "envases_a_revertir": sum(row.envases for row in rows),
            "articulos_con_saldo_final_negativo": len({
                (row.almacen, row.articulo) for row in rows if row.saldo_articulo_despues < 0
            }),
            "lotes_con_saldo_final_negativo": len({
                (row.almacen, row.articulo, row.lote, row.caducidad)
                for row in rows if row.saldo_lote_despues < 0
            }),
        }
        encoded = json.dumps(payload, default=str, sort_keys=True, ensure_ascii=False)
        return {**payload, "huella": sha256(encoded.encode()).hexdigest()}

    def _plan(self, session: Session) -> list[ReversalLine]:
        rows = []
        for number, document, expected_lines, expected_total in TARGETS:
            matches = list(session.exec(select(Pedido, Albaran).join(
                Albaran, Albaran.pedido_id == Pedido.pedido_id,
            ).where(Pedido.pedido_numero == number, Albaran.albaran_numero == document)))
            if len(matches) != 1:
                raise ValueError(f"El pedido {number} y albarán {document} deben identificar una sola recepción.")
            order, delivery = matches[0]
            if not order.almacen_id or delivery.almacen_id != order.almacen_id:
                raise ValueError(f"El almacén del albarán {document} no coincide con el pedido.")
            if session.exec(select(AlmacenMovimiento.id).where(
                AlmacenMovimiento.almacen_id == order.almacen_id,
                AlmacenMovimiento.pedido_albaran_numero == document,
                AlmacenMovimiento.albaran_item_id == "",
            )).first() is not None:
                raise ValueError(f"El albarán {document} tiene entradas sin vincular.")
            items = list(session.exec(select(AlbaranItem).where(
                AlbaranItem.albaran_id == delivery.albaran_id,
            ).order_by(AlbaranItem.item_id)))
            if len(items) != expected_lines or sum(i.articulo_cantidad for i in items) != expected_total:
                raise ValueError(f"Las líneas o cantidades del pedido {number} han cambiado.")
            for item in items:
                if (item.pedido_id != order.pedido_id or item.fecha_recepcion_fisica is not None
                        or item.cantidad_recibida_confirmada is not None
                        or not isfinite(item.articulo_cantidad) or item.articulo_cantidad <= 0):
                    raise ValueError(f"Línea incompatible con la regularización: {item.item_id}.")
                if session.exec(select(PedidoFaltante.incidencia_id).where(
                    (PedidoFaltante.albaran_item_id == item.item_id) |
                    (PedidoFaltante.reposicion_item_id == item.item_id),
                )).first() is not None:
                    raise ValueError(f"La línea {item.item_id} está vinculada a un faltante.")
                linked = list(session.exec(select(AlmacenMovimiento, has_receipt_reversal()).where(
                    AlmacenMovimiento.albaran_item_id == item.item_id,
                ).order_by(AlmacenMovimiento.id)))
                if item.recepcion_fisica_pendiente and len(linked) == 2 and linked[0][1]:
                    continue
                if item.recepcion_fisica_pendiente or len(linked) != 1 or linked[0][1]:
                    raise ValueError(f"Historial inesperado para la línea {item.item_id}.")
                move = linked[0][0]
                if session.get(PedidoFaltanteMovimiento, move.id) is not None:
                    raise ValueError(f"La entrada {move.id} pertenece a una corrección de faltante.")
                if ((move.almacen_id, move.pedido_numero, move.pedido_albaran_numero,
                     move.articulo_id, move.articulo_lote, move.articulo_caducidad, move.cantidad)
                    != (order.almacen_id, number, document, item.articulo_id, item.articulo_lote,
                        item.articulo_caducidad, item.articulo_cantidad)):
                    raise ValueError(f"La entrada {move.id} no coincide con su línea de albarán.")
                article = select(func.coalesce(func.sum(AlmacenMovimiento.cantidad), 0)).where(
                    AlmacenMovimiento.almacen_id == move.almacen_id,
                    AlmacenMovimiento.articulo_id == move.articulo_id,
                )
                lot = article.where(AlmacenMovimiento.articulo_lote == move.articulo_lote,
                                    AlmacenMovimiento.articulo_caducidad == move.articulo_caducidad)
                before_article = session.exec(article).one()
                before_lot = session.exec(lot).one()
                rows.append(ReversalLine(number, document, item.item_id, move.id, move.almacen_id,
                    move.articulo_id, item.articulo_codigo, move.articulo_lote, move.articulo_caducidad,
                    move.fecha_pedido, move.cantidad, before_lot, before_lot, before_article, before_article))
        for row in rows:
            same_article = [r for r in rows if (r.almacen, r.articulo) == (row.almacen, row.articulo)]
            row.saldo_articulo_despues -= sum(r.envases for r in same_article)
            row.saldo_lote_despues -= sum(r.envases for r in same_article
                                          if (r.lote, r.caducidad) == (row.lote, row.caducidad))
        return rows

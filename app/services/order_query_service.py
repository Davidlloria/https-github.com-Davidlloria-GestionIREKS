from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, cast

from sqlmodel import Session, select

from app.core.database import engine
from app.core.pagination import DEFAULT_PAGE_LIMIT, page_items
from app.models import (
    Albaran,
    AlbaranItem,
    Cliente,
    Distribuidor,
    Fabricante,
    Familia,
    IngredienteIreks,
    Pedido,
    PedidoItem,
    PedidoPendiente,
    PedidoFaltante,
    PedidoIncidencia,
    PedidoRecepcionAsignacion,
    PedidoRecepcionRevision,
    PedidoRecepcionReparto,
    Subfamilia,
)
from app.schemas.orders import (
    OrderItemListResponse,
    OrderItemRead,
    OrderListItem,
    OrderListResponse,
    OrderPendingListResponse,
    OrderPendingRead,
    OrderRead,
)


@dataclass
class OrderListRow:
    pedido_id: str
    almacen_id: str
    almacen_nombre: str
    pedido_fecha: date
    pedido_numero: str
    pedido_albaran_numero: str
    pedido_factura_numero: str
    pedido_ref: str
    pedido_estado: str
    semana: int
    total_kg: float


@dataclass
class ArticleOrderHistoryRow:
    pedido_id: str
    pedido_fecha: date
    pedido_numero: str
    unidades: float


@dataclass
class PendingAggregateRow:
    pedido_id: str
    articulo_id: str
    cantidad_pedida: float
    cantidad_recibida: float
    cantidad_pendiente: float
    estado: str = "pendiente"


@dataclass
class WarehouseFilterOption:
    label: str
    value: str


def open_shortage_units(session: Session, order_ids: list[str]) -> dict[tuple[str, str], float]:
    """Units already tracked in Incidencias, excluded from ordinary demand."""
    shortages: dict[tuple[str, str], float] = {}
    for shortage, incident, item in session.exec(
        select(PedidoFaltante, PedidoIncidencia, AlbaranItem)
        .join(PedidoIncidencia, PedidoIncidencia.incidencia_id == PedidoFaltante.incidencia_id)
        .join(AlbaranItem, AlbaranItem.item_id == PedidoFaltante.albaran_item_id)
        .where(PedidoIncidencia.pedido_id.in_(order_ids),
               PedidoFaltante.confirmado == True,
               PedidoFaltante.estado.in_(["confirmado", "reclamada"]))
    ):
        key = (incident.pedido_id, item.articulo_id)
        shortages[key] = shortages.get(key, 0.0) + max(
            0.0, shortage.cantidad_documentada - shortage.cantidad_recibida)
    return shortages


class OrderQueryService:
    _DIRECT_CLIENT_TYPES = {"directo", "cliente directo", "cliente_directo"}

    def list_active_ingredients(self) -> list[IngredienteIreks]:
        with Session(engine) as session:
            return list(
                session.exec(
                    select(IngredienteIreks)
                    .where(IngredienteIreks.articulo_status_en_lista == True)  # noqa: E712
                    .order_by(IngredienteIreks.articulo_descripcion, IngredienteIreks.articulo_referencia)
                )
            )

    def order_dialog_catalogs(
        self,
        almacen_id: str,
        preload_history: bool,
        *,
        reference_date: date | None = None,
        exclude_pedido_id: str = "",
        history_limit: int = 1,
    ) -> tuple[list[IngredienteIreks], list[Fabricante], list[Familia], list[Subfamilia], dict[str, float], dict[str, float]]:
        clean_exclude_pedido_id = str(exclude_pedido_id or "").strip()
        clean_reference_date = reference_date or date.today()
        with Session(engine) as session:
            rows = list(
                session.exec(
                    select(IngredienteIreks)
                    .where(IngredienteIreks.articulo_status_en_lista == True)  # noqa: E712
                    .order_by(IngredienteIreks.articulo_descripcion, IngredienteIreks.articulo_referencia)
                )
            )
            fabricantes = list(session.exec(select(Fabricante).order_by(Fabricante.fabricante_nombre)))
            familias = list(session.exec(select(Familia).order_by(Familia.articulo_familia_nombre)))
            subfamilias = list(session.exec(select(Subfamilia).order_by(Subfamilia.articulo_subfamilia_nombre)))
            prev_qty_by_articulo: dict[str, float] = {}
            pending_qty_by_articulo: dict[str, float] = {}
            if preload_history:
                prev_order_query = select(Pedido).where(
                    Pedido.almacen_id == almacen_id,
                    Pedido.pedido_fecha <= clean_reference_date,
                )
                if clean_exclude_pedido_id:
                    prev_order_query = prev_order_query.where(Pedido.pedido_id != clean_exclude_pedido_id)
                prev_orders = list(session.exec(
                    prev_order_query.order_by(
                        Pedido.pedido_fecha.desc(),
                        Pedido.pedido_numero.desc(),
                        Pedido.pedido_id.desc(),
                    ).limit(max(1, int(history_limit)))
                ))
                if prev_orders:
                    prev_order_ids = [order.pedido_id for order in prev_orders]
                    prev_received_rows = list(
                        session.exec(
                            select(AlbaranItem)
                            .where(AlbaranItem.pedido_id.in_(prev_order_ids))
                            .order_by(AlbaranItem.albaran_fecha, AlbaranItem.albaran_numero, AlbaranItem.item_id)
                        )
                    )
                    for item in prev_received_rows:
                        articulo_id = str(getattr(item, "articulo_id", "") or "").strip()
                        if not articulo_id:
                            continue
                        prev_qty_by_articulo[articulo_id] = prev_qty_by_articulo.get(articulo_id, 0.0) + item.cantidad_operativa
                pendientes_rows = list(
                    session.exec(
                        select(PedidoPendiente, Pedido)
                        .join(Pedido, Pedido.pedido_id == PedidoPendiente.pedido_id)
                        .where(
                            Pedido.almacen_id == almacen_id,
                            Pedido.pedido_fecha < clean_reference_date,
                            Pedido.pedido_id != clean_exclude_pedido_id,
                            PedidoPendiente.estado == "pendiente",
                        )
                    )
                )
                for pending, _pedido in pendientes_rows:
                    articulo_id = str(getattr(pending, "articulo_id", "") or "").strip()
                    if not articulo_id:
                        continue
                    qty = float(getattr(pending, "cantidad_pendiente", 0.0) or 0.0)
                    if qty > 0:
                        pending_qty_by_articulo[articulo_id] = pending_qty_by_articulo.get(articulo_id, 0.0) + qty
        return rows, fabricantes, familias, subfamilias, prev_qty_by_articulo, pending_qty_by_articulo

    def list_article_order_history(
        self,
        almacen_id: str,
        articulo_id: str,
        *,
        reference_date: date | None = None,
        exclude_pedido_id: str = "",
        limit: int = 5,
    ) -> list[ArticleOrderHistoryRow]:
        clean_almacen_id = str(almacen_id or "").strip()
        clean_articulo_id = str(articulo_id or "").strip()
        clean_exclude_pedido_id = str(exclude_pedido_id or "").strip()
        clean_limit = max(0, int(limit or 0))
        if not clean_almacen_id or not clean_articulo_id or clean_limit == 0:
            return []

        query = (
            select(PedidoItem, Pedido)
            .join(Pedido, Pedido.pedido_id == PedidoItem.pedido_id)
            .where(
                Pedido.almacen_id == clean_almacen_id,
                PedidoItem.articulo_id == clean_articulo_id,
            )
        )
        if reference_date is not None:
            query = query.where(Pedido.pedido_fecha <= reference_date)
        if clean_exclude_pedido_id:
            query = query.where(Pedido.pedido_id != clean_exclude_pedido_id)
        query = query.order_by(
            Pedido.pedido_fecha.desc(),
            Pedido.pedido_numero.desc(),
            Pedido.pedido_id.desc(),
            PedidoItem.item_id,
        )

        history: list[ArticleOrderHistoryRow] = []
        by_pedido_id: dict[str, ArticleOrderHistoryRow] = {}
        with Session(engine) as session:
            for item, pedido in session.exec(query):
                pedido_id = str(getattr(pedido, "pedido_id", "") or "").strip()
                if not pedido_id:
                    continue
                existing = by_pedido_id.get(pedido_id)
                units = float(getattr(item, "articulo_cantidad", 0.0) or 0.0)
                if existing is not None:
                    existing.unidades += units
                    continue
                if len(history) >= clean_limit:
                    break
                row = ArticleOrderHistoryRow(
                    pedido_id=pedido_id,
                    pedido_fecha=pedido.pedido_fecha,
                    pedido_numero=str(getattr(pedido, "pedido_numero", "") or "").strip(),
                    unidades=units,
                )
                history.append(row)
                by_pedido_id[pedido_id] = row
        return history

    def resolve_warehouse_id(self, raw_value: str) -> str:
        candidate = str(raw_value or "").strip()
        if not candidate:
            return ""
        with Session(engine) as session:
            direct = session.get(Cliente, candidate)
            if direct is not None:
                return str(direct.cliente_id or "").strip()
            distributor = session.get(Distribuidor, candidate)
            if distributor is not None:
                return str(distributor.distribuidor_id or "").strip()

            client_rows = list(session.exec(select(Cliente)))
            distributor_rows = list(session.exec(select(Distribuidor)))
        normalized = candidate.strip().lower()
        for row in client_rows:
            tipo = str(getattr(row, "cliente_tipo", "") or "").strip().lower()
            if tipo not in self._DIRECT_CLIENT_TYPES:
                continue
            nombre_comercial = str(getattr(row, "cliente_nombre_comercial", "") or "").strip()
            nombre_fiscal = str(getattr(row, "cliente_nombre_fiscal", "") or "").strip()
            if normalized in {nombre_comercial.lower(), nombre_fiscal.lower()}:
                return str(getattr(row, "cliente_id", "") or "").strip()
        for row in distributor_rows:
            nombre_comercial = str(getattr(row, "distribuidor_nombre_comercial", "") or "").strip()
            razon_social = str(getattr(row, "distribuidor_razon_social", "") or "").strip()
            if normalized in {nombre_comercial.lower(), razon_social.lower()}:
                return str(getattr(row, "distribuidor_id", "") or "").strip()
        return candidate

    def get_order_edit_payload(self, pedido_id: str) -> tuple[Pedido, dict[str, float]]:
        with Session(engine) as session:
            pedido = session.get(Pedido, pedido_id)
            if pedido is None:
                raise ValueError("Pedido no encontrado.")
            rows = list(session.exec(select(PedidoItem).where(PedidoItem.pedido_id == pedido_id)))
        qty_by_articulo: dict[str, float] = {}
        for item in rows:
            articulo_id = str(getattr(item, "articulo_id", "") or "").strip()
            if not articulo_id:
                continue
            qty_by_articulo[articulo_id] = qty_by_articulo.get(articulo_id, 0.0) + float(
                getattr(item, "articulo_cantidad", 0.0) or 0.0
            )
        return pedido, qty_by_articulo

    def detail_payload(self, pedido_id: str) -> OrderRead | None:
        clean_pedido_id = str(pedido_id or "").strip()
        if not clean_pedido_id:
            return None
        with Session(engine) as session:
            row = session.get(Pedido, clean_pedido_id)
        return OrderRead.from_entity(row) if row is not None else None

    def _build_operational_assignment(
        self,
        session: Session,
        pedido_id: str,
        *,
        unassigned_receipts: dict[str, dict[str, float]] | None = None,
        receipt_allocations: dict[str, dict[str, float]] | None = None,
    ) -> tuple[Pedido | None, dict[tuple[str, str], dict[str, float]], dict[str, Pedido]]:
        clean_pedido_id = str(pedido_id or "").strip()
        if not clean_pedido_id:
            return None, {}, {}
        pedido = session.get(Pedido, clean_pedido_id)
        if pedido is None:
            return None, {}, {}
        almacen_id = str(getattr(pedido, "almacen_id", "") or "").strip()
        if not almacen_id:
            return pedido, {}, {}

        pedidos_almacen = list(
            session.exec(
                select(Pedido)
                .where(Pedido.almacen_id == almacen_id)
                .order_by(cast(Any, Pedido.pedido_fecha), Pedido.pedido_numero, Pedido.pedido_id)
            )
        )
        pedido_by_id = {
            str(getattr(row, "pedido_id", "") or "").strip(): row
            for row in pedidos_almacen
            if str(getattr(row, "pedido_id", "") or "").strip()
        }
        pedido_ids = list(pedido_by_id.keys())
        if not pedido_ids:
            return pedido, {}, pedido_by_id
        delivered_orders = set(session.exec(select(Albaran.pedido_id).where(
            Albaran.pedido_id.in_(pedido_ids))))

        ordered_rows = list(
            session.exec(select(PedidoItem).where(cast(Any, PedidoItem.pedido_id).in_(pedido_ids)))
        )
        ordered_by_article_pedido: dict[str, dict[str, float]] = {}
        for row in ordered_rows:
            row_pedido_id = str(getattr(row, "pedido_id", "") or "").strip()
            articulo_id = str(getattr(row, "articulo_id", "") or "").strip()
            if not row_pedido_id or not articulo_id:
                continue
            by_pedido = ordered_by_article_pedido.setdefault(articulo_id, {})
            by_pedido[row_pedido_id] = by_pedido.get(row_pedido_id, 0.0) + float(getattr(row, "articulo_cantidad", 0.0) or 0.0)

        from app.models import PedidoFaltante, PedidoIncidencia
        cancelled: dict[tuple[str, str], float] = {}
        for shortage, incident, line in session.exec(
            select(PedidoFaltante, PedidoIncidencia, AlbaranItem)
            .join(PedidoIncidencia, PedidoIncidencia.incidencia_id == PedidoFaltante.incidencia_id)
            .join(AlbaranItem, AlbaranItem.item_id == PedidoFaltante.albaran_item_id)
            .where(PedidoFaltante.resolucion == "abono", PedidoIncidencia.pedido_id.in_(pedido_ids))
        ):
            key = (incident.pedido_id, line.articulo_id)
            cancelled[key] = cancelled.get(key, 0.0) + shortage.cantidad_documentada - shortage.cantidad_recibida
        stats: dict[tuple[str, str], dict[str, float]] = {}
        open_by_article: dict[str, list[dict[str, float | str]]] = {}
        pedido_order = {pid: idx for idx, pid in enumerate(pedido_ids)}
        for articulo_id, by_pedido in ordered_by_article_pedido.items():
            for row_pedido_id in sorted(by_pedido.keys(), key=lambda pid: pedido_order.get(pid, 10**9)):
                ordered_qty = float(by_pedido.get(row_pedido_id, 0.0) or 0.0)
                if ordered_qty <= 1e-9:
                    continue
                stats[(row_pedido_id, articulo_id)] = {"ordered": ordered_qty, "received": 0.0}
                cancelled_qty = cancelled.get((row_pedido_id, articulo_id), 0.0)
                if cancelled_qty:
                    stats[(row_pedido_id, articulo_id)]["cancelled"] = cancelled_qty
                open_by_article.setdefault(articulo_id, []).append({"pedido_id": row_pedido_id, "remaining": max(0.0, ordered_qty - cancelled_qty)})

        albaran_rows = list(
            session.exec(
                select(AlbaranItem, Albaran)
                .outerjoin(Albaran, cast(Any, Albaran.albaran_id == AlbaranItem.albaran_id))
                .where(cast(Any, AlbaranItem.pedido_id).in_(pedido_ids))
                .order_by(cast(Any, Albaran.albaran_fecha), Albaran.albaran_numero, AlbaranItem.item_id)
            )
        )
        assignments = {
            row.albaran_item_id: row.pedido_id
            for row in session.exec(select(PedidoRecepcionAsignacion))
        }
        from app.services.order_receipt_assignment_service import receipt_fingerprint
        reviews = {row.albaran_item_id: row for row in session.exec(select(PedidoRecepcionRevision))}
        splits: dict[str, list[PedidoRecepcionReparto]] = {}
        for split in session.exec(select(PedidoRecepcionReparto)):
            splits.setdefault(split.albaran_item_id, []).append(split)
        # Reserve explicit destinations before automatic chronological allocation.
        albaran_rows.sort(key=lambda pair: pair[0].item_id not in assignments and pair[0].item_id not in reviews)
        for albaran_item, _albaran in albaran_rows:
            articulo_id = str(getattr(albaran_item, "articulo_id", "") or "").strip()
            allocated: dict[str, float] = {}
            if receipt_allocations is not None:
                receipt_allocations[albaran_item.item_id] = allocated
            review = reviews.get(albaran_item.item_id)
            if review is not None:
                if review.estado != "pendiente" and review.huella == receipt_fingerprint(albaran_item):
                    for split in splits.get(albaran_item.item_id, []):
                        for target in open_by_article.get(articulo_id, []):
                            if (target["pedido_id"] == split.pedido_id
                                    and pedido_by_id[split.pedido_id].pedido_fecha <= albaran_item.albaran_fecha):
                                applied = min(float(target["remaining"]), split.cantidad)
                                stats[(split.pedido_id, articulo_id)]["received"] += applied
                                allocated[split.pedido_id] = applied
                                target["remaining"] = float(target["remaining"]) - applied
                                break
                continue  # Deferred units and excess must never fall through to FIFO.
            source_pedido_id = str(getattr(albaran_item, "pedido_id", "") or "").strip()
            source_pedido_id = assignments.get(albaran_item.item_id, source_pedido_id)
            cantidad = albaran_item.cantidad_operativa
            if not articulo_id or cantidad <= 1e-9:
                continue
            pending_queue = open_by_article.get(articulo_id, [])
            remaining = cantidad
            if (source_pedido_id in pedido_by_id and pending_queue
                    and pedido_by_id[source_pedido_id].pedido_fecha <= albaran_item.albaran_fecha):
                own_index = next(
                    (
                        idx
                        for idx, candidate in enumerate(pending_queue)
                        if str(candidate.get("pedido_id") or "").strip() == source_pedido_id
                    ),
                    -1,
                )
                if own_index >= 0:
                    target = pending_queue[own_index]
                    target_remaining = float(target.get("remaining", 0.0) or 0.0)
                    if target_remaining > 1e-9:
                        applied = min(target_remaining, remaining)
                        stats[(source_pedido_id, articulo_id)]["received"] += applied
                        allocated[source_pedido_id] = applied
                        target["remaining"] = target_remaining - applied
                        remaining -= applied
                    if float(target.get("remaining", 0.0) or 0.0) <= 1e-9:
                        pending_queue.pop(own_index)
            eligible = [target for target in pending_queue
                        if float(target["remaining"]) > 1e-9
                        and str(target["pedido_id"]) in delivered_orders
                        and pedido_by_id[str(target["pedido_id"])].pedido_fecha <= albaran_item.albaran_fecha]
            # Historical surplus cannot fund future orders or choose among several destinations.
            if remaining > 1e-9 and len(eligible) == 1 and albaran_item.item_id not in assignments:
                target = eligible[0]
                target_pedido_id = str(target.get("pedido_id") or "").strip()
                target_remaining = float(target.get("remaining", 0.0) or 0.0)
                applied = min(target_remaining, remaining)
                stats[(target_pedido_id, articulo_id)]["received"] += applied
                allocated[target_pedido_id] = allocated.get(target_pedido_id, 0.0) + applied
                target["remaining"] = target_remaining - applied
                remaining -= applied
                if float(target["remaining"] or 0.0) <= 1e-9:
                    pending_queue.remove(target)
            if remaining > 1e-9 and unassigned_receipts is not None:
                unassigned_receipts[albaran_item.item_id] = allocated

        return pedido, stats, pedido_by_id

    def list_order_items(
        self,
        pedido_id: str,
    ) -> tuple[list[tuple[PedidoItem, IngredienteIreks | None]], set[str], dict[str, float]]:
        clean_pedido_id = str(pedido_id or "").strip()
        if not clean_pedido_id:
            return [], set(), {}
        with Session(engine) as session:
            rows = list(
                session.exec(
                    select(PedidoItem, IngredienteIreks)
                    .outerjoin(IngredienteIreks, cast(Any, IngredienteIreks.articulo_id == PedidoItem.articulo_id))
                    .where(PedidoItem.pedido_id == clean_pedido_id)
                    .order_by(PedidoItem.item_id)
                )
            )
            _pedido, stats, _pedido_by_id = self._build_operational_assignment(session, clean_pedido_id)
        pending_article_ids = {
            articulo_id
            for (row_pedido_id, articulo_id), values in stats.items()
            if row_pedido_id == clean_pedido_id and float((values.get("ordered", 0.0) or 0.0) - (values.get("received", 0.0) or 0.0) - values.get("cancelled", 0.0)) > 1e-9
        }
        received_by_article = {
            articulo_id: float(values.get("received", 0.0) or 0.0)
            for (row_pedido_id, articulo_id), values in stats.items()
            if row_pedido_id == clean_pedido_id and values.get("received", 0.0)
        }
        return rows, pending_article_ids, received_by_article

    def list_order_items_payload(
        self,
        pedido_id: str,
        *,
        limit: int = DEFAULT_PAGE_LIMIT,
        offset: int = 0,
    ) -> OrderItemListResponse:
        rows, _pending_article_ids, _received_by_article = self.list_order_items(pedido_id)
        items = [item for item, _article in rows]
        return OrderItemListResponse(
            items=OrderItemRead.list_from_entities(page_items(items, limit=limit, offset=offset)),
            total=len(items),
            limit=limit,
            offset=offset,
        )

    def list_albaranes(self, pedido_id: str) -> list[Albaran]:
        clean_pedido_id = str(pedido_id or "").strip()
        if not clean_pedido_id:
            return []
        with Session(engine) as session:
            return list(
                session.exec(
                    select(Albaran)
                    .where(Albaran.pedido_id == clean_pedido_id)
                    .order_by(Albaran.albaran_fecha.desc(), Albaran.albaran_numero)
                )
            )

    def list_albaran_items(
        self,
        pedido_id: str,
        albaran_id: str = "",
    ) -> tuple[list[tuple[AlbaranItem, IngredienteIreks | None]], set[str]]:
        clean_pedido_id = str(pedido_id or "").strip()
        clean_albaran_id = str(albaran_id or "").strip()
        if not clean_pedido_id:
            return [], set()
        with Session(engine) as session:
            query = (
                select(AlbaranItem, IngredienteIreks)
                .outerjoin(IngredienteIreks, cast(Any, IngredienteIreks.articulo_id == AlbaranItem.articulo_id))
                .where(AlbaranItem.pedido_id == clean_pedido_id)
            )
            if clean_albaran_id:
                query = query.where(AlbaranItem.albaran_id == clean_albaran_id)
            rows = list(session.exec(query.order_by(AlbaranItem.item_id)))
            excess_rows = list(
                session.exec(
                    select(PedidoPendiente).where(
                        PedidoPendiente.pedido_id == clean_pedido_id,
                        PedidoPendiente.estado == "exceso",
                    )
                )
            )
        excess_article_ids = {
            str(getattr(row, "articulo_id", "") or "").strip()
            for row in excess_rows
            if float(getattr(row, "cantidad_recibida", 0.0) or 0.0) > 1e-9
        }
        return rows, excess_article_ids

    def list_pendientes(self, pedido_id: str) -> tuple[list[PedidoPendiente], list[IngredienteIreks]]:
        clean_pedido_id = str(pedido_id or "").strip()
        if not clean_pedido_id:
            return [], []
        with Session(engine) as session:
            rows = list(session.exec(select(PedidoPendiente).where(PedidoPendiente.pedido_id == clean_pedido_id)))
            article_ids = sorted(
                {str(getattr(x, "articulo_id", "") or "").strip() for x in rows if str(getattr(x, "articulo_id", "") or "").strip()}
            )
            articles = (
                list(session.exec(select(IngredienteIreks).where(cast(Any, IngredienteIreks.articulo_id).in_(article_ids))))
                if article_ids
                else []
            )
        return rows, articles


    def list_pendientes_acumulados(self, pedido_id: str) -> tuple[list[tuple[PendingAggregateRow, Pedido]], list[IngredienteIreks]]:
        clean_pedido_id = str(pedido_id or "").strip()
        if not clean_pedido_id:
            return [], []
        with Session(engine) as session:
            pedido, stats, pedido_by_id = self._build_operational_assignment(session, clean_pedido_id)
            if pedido is None:
                return [], []
            orders_with_delivery = set(session.exec(
                select(Albaran.pedido_id)
                .where(cast(Any, Albaran.pedido_id).in_(list(pedido_by_id)))
            ))
            rows: list[tuple[PendingAggregateRow, Pedido]] = []
            article_ids: set[str] = set()
            # Confirmed missing deliveries are followed in Incidencias, not in
            # this list. Keep operational allocations intact for replacements.
            shortages = open_shortage_units(session, list(pedido_by_id))
            for (row_pedido_id, articulo_id), values in stats.items():
                if row_pedido_id not in orders_with_delivery:
                    continue
                ordered = float(values.get("ordered", 0.0) or 0.0)
                received = float(values.get("received", 0.0) or 0.0)
                pending = ordered - received - values.get("cancelled", 0.0) - shortages.get((row_pedido_id, articulo_id), 0.0)
                if pending <= 1e-9:
                    continue
                pedido_row = pedido_by_id.get(row_pedido_id)
                if pedido_row is None:
                    continue
                rows.append((
                    PendingAggregateRow(
                        pedido_id=row_pedido_id,
                        articulo_id=articulo_id,
                        cantidad_pedida=ordered,
                        cantidad_recibida=received,
                        cantidad_pendiente=pending,
                        estado="pendiente",
                    ),
                    pedido_row,
                ))
                article_ids.add(articulo_id)
            articles = (
                list(session.exec(select(IngredienteIreks).where(cast(Any, IngredienteIreks.articulo_id).in_(sorted(article_ids)))))
                if article_ids
                else []
            )
        rows.sort(key=lambda pair: (pair[1].pedido_fecha, pair[1].pedido_numero, pair[1].pedido_id, pair[0].articulo_id))
        return rows, articles

    def list_pendientes_payload(
        self,
        pedido_id: str,
        *,
        limit: int = DEFAULT_PAGE_LIMIT,
        offset: int = 0,
    ) -> OrderPendingListResponse:
        rows, _articles = self.list_pendientes(pedido_id)
        return OrderPendingListResponse(
            items=OrderPendingRead.list_from_entities(page_items(rows, limit=limit, offset=offset)),
            total=len(rows),
            limit=limit,
            offset=offset,
        )

    def warehouse_filter_options(self) -> list[WarehouseFilterOption]:
        with Session(engine) as session:
            distributors = list(
                session.exec(
                    select(Distribuidor).order_by(
                        Distribuidor.distribuidor_nombre_comercial,
                        Distribuidor.distribuidor_razon_social,
                    )
                )
            )
            clients = list(
                session.exec(
                    select(Cliente).order_by(Cliente.cliente_nombre_comercial, Cliente.cliente_nombre_fiscal)
                )
            )
        options = [WarehouseFilterOption("Todos", "")]
        for row in distributors:
            distribuidor_id = str(getattr(row, "distribuidor_id", "") or "").strip()
            if not distribuidor_id:
                continue
            label = self._warehouse_option_label(
                str(getattr(row, "distribuidor_nombre_comercial", "") or "").strip(),
                str(getattr(row, "distribuidor_razon_social", "") or "").strip(),
                "Distribuidor",
                distribuidor_id,
            )
            options.append(WarehouseFilterOption(label, distribuidor_id))
        for row in clients:
            tipo = str(getattr(row, "cliente_tipo", "") or "").strip().lower()
            if tipo not in self._DIRECT_CLIENT_TYPES:
                continue
            cliente_id = str(getattr(row, "cliente_id", "") or "").strip()
            if not cliente_id:
                continue
            label = self._warehouse_option_label(
                str(getattr(row, "cliente_nombre_comercial", "") or "").strip(),
                str(getattr(row, "cliente_nombre_fiscal", "") or "").strip(),
                "Cliente directo",
                cliente_id,
            )
            options.append(WarehouseFilterOption(label, cliente_id))
        options[1:] = sorted(options[1:], key=lambda option: option.label.casefold())
        return options

    def list_raw_orders(self) -> list[Pedido]:
        with Session(engine) as session:
            return list(session.exec(select(Pedido).order_by(Pedido.pedido_fecha.desc(), Pedido.pedido_numero)))

    def list_order_rows(
        self,
        *,
        year_filter: str,
        month_from: int,
        month_to: int,
        almacen_filter: str,
        limit: int = DEFAULT_PAGE_LIMIT,
        offset: int = 0,
    ) -> list[OrderListRow]:
        pedidos = self.list_raw_orders()
        with Session(engine) as session:
            clients = list(session.exec(select(Cliente)))
            distributors = list(session.exec(select(Distribuidor)))
        warehouse_name_by_id = self._build_warehouse_name_map(clients, distributors)

        filtered = self._filter_orders(
            pedidos,
            year_filter=year_filter,
            month_from=month_from,
            month_to=month_to,
            almacen_filter=almacen_filter,
        )

        page = page_items(filtered, limit=limit, offset=offset)
        totals_map = self.pedido_totals_kg([str(row.pedido_id or "") for row in page])
        out: list[OrderListRow] = []
        for row in page:
            pedido_id = str(row.pedido_id or "")
            almacen_id = str(row.almacen_id or "")
            p_date = self.parse_date(row.pedido_fecha)
            out.append(
                OrderListRow(
                    pedido_id=pedido_id,
                    almacen_id=almacen_id,
                    almacen_nombre=warehouse_name_by_id.get(almacen_id, almacen_id),
                    pedido_fecha=p_date,
                    pedido_numero=str(row.pedido_numero or ""),
                    pedido_albaran_numero=str(row.pedido_albaran_numero or ""),
                    pedido_factura_numero=str(row.pedido_factura_numero or ""),
                    pedido_ref=str(row.pedido_ref or ""),
                    pedido_estado=str(getattr(row, "pedido_estado", "") or "").strip().upper(),
                    semana=int(p_date.isocalendar()[1]),
                    total_kg=float(totals_map.get(pedido_id, 0.0)),
                )
            )
        return out

    def list_order_payloads(
        self,
        *,
        year_filter: str = "",
        month_from: int = 0,
        month_to: int = 0,
        almacen_filter: str = "",
        limit: int = DEFAULT_PAGE_LIMIT,
        offset: int = 0,
    ) -> OrderListResponse:
        filtered = self._filter_orders(
            self.list_raw_orders(),
            year_filter=year_filter,
            month_from=month_from,
            month_to=month_to,
            almacen_filter=almacen_filter,
        )
        rows = self.list_order_rows(
            year_filter=year_filter,
            month_from=month_from,
            month_to=month_to,
            almacen_filter=almacen_filter,
            limit=limit,
            offset=offset,
        )
        return OrderListResponse(
            items=OrderListItem.list_from_entities(rows),
            total=len(filtered),
            limit=limit,
            offset=offset,
        )

    def _filter_orders(
        self,
        pedidos: list[Pedido],
        *,
        year_filter: str,
        month_from: int,
        month_to: int,
        almacen_filter: str,
    ) -> list[Pedido]:
        if month_from and month_to and month_from > month_to:
            month_from, month_to = month_to, month_from

        filtered: list[Pedido] = []
        for row in pedidos:
            p_date = self.parse_date(row.pedido_fecha)
            if year_filter and str(p_date.year) != year_filter:
                continue
            if month_from and p_date.month < month_from:
                continue
            if month_to and p_date.month > month_to:
                continue
            if almacen_filter and str(row.almacen_id or "").strip() != almacen_filter:
                continue
            filtered.append(row)
        return filtered

    @staticmethod
    def _warehouse_display_name(primary: str, secondary: str, fallback: str) -> str:
        label = str(primary or "").strip() or str(secondary or "").strip()
        return label or fallback

    @classmethod
    def _warehouse_option_label(cls, primary: str, secondary: str, kind: str, fallback: str) -> str:
        return f"{cls._warehouse_display_name(primary, secondary, fallback)} ({kind})"

    def _build_warehouse_name_map(self, clients: list[Cliente], distributors: list[Distribuidor]) -> dict[str, str]:
        name_by_id: dict[str, str] = {}
        for row in distributors:
            distribuidor_id = str(getattr(row, "distribuidor_id", "") or "").strip()
            if not distribuidor_id:
                continue
            name_by_id[distribuidor_id] = self._warehouse_display_name(
                str(getattr(row, "distribuidor_nombre_comercial", "") or "").strip(),
                str(getattr(row, "distribuidor_razon_social", "") or "").strip(),
                distribuidor_id,
            )
        for row in clients:
            cliente_id = str(getattr(row, "cliente_id", "") or "").strip()
            if not cliente_id:
                continue
            name_by_id[cliente_id] = self._warehouse_display_name(
                str(getattr(row, "cliente_nombre_comercial", "") or "").strip(),
                str(getattr(row, "cliente_nombre_fiscal", "") or "").strip(),
                cliente_id,
            )
        return name_by_id

    def pedido_totals_kg(self, pedido_ids: list[str]) -> dict[str, float]:
        if not pedido_ids:
            return {}
        with engine.begin() as conn:
            tables = {row[0] for row in conn.exec_driver_sql("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            if "pedidos_items" in tables:
                placeholders = ", ".join(["?"] * len(pedido_ids))
                rows = conn.exec_driver_sql(
                    f"""
                    SELECT pi.pedido_id, COALESCE(SUM(COALESCE(pi.articulo_cantidad, 0) * COALESCE(pr.articulo_envase_peso_total, 0)), 0)
                    FROM pedidos_items pi
                    LEFT JOIN productos_ireks pr ON pr.articulo_id = pi.articulo_id
                    WHERE pi.pedido_id IN ({placeholders})
                    GROUP BY pi.pedido_id
                    """,
                    tuple(pedido_ids),
                ).fetchall()
                return {str(row[0]): float(row[1] or 0.0) for row in rows}

            table_name = "pedido_items" if "pedido_items" in tables else ""
            if not table_name:
                return {}
            info_rows = conn.exec_driver_sql(f"PRAGMA table_info({table_name})").fetchall()
            columns = {str(row[1]) for row in info_rows}
            if "pedido_id" not in columns:
                return {}
            kg_col = ""
            for candidate in ("articulo_cantidad", "kg", "kilos", "pedido_item_kg", "total_kg", "cantidad_kg"):
                if candidate in columns:
                    kg_col = candidate
                    break
            if not kg_col:
                return {}
            placeholders = ", ".join(["?"] * len(pedido_ids))
            rows = conn.exec_driver_sql(
                f"""
                SELECT pedido_id, COALESCE(SUM({kg_col}), 0)
                FROM {table_name}
                WHERE pedido_id IN ({placeholders})
                GROUP BY pedido_id
                """,
                tuple(pedido_ids),
            ).fetchall()
        return {str(row[0]): float(row[1] or 0.0) for row in rows}

    @staticmethod
    def parse_date(value: object) -> date:
        if isinstance(value, datetime):
            return value.date()
        if isinstance(value, date):
            return value
        text = str(value or "").strip()
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d", "%d/%m/%y", "%d-%m-%y"):
            try:
                return datetime.strptime(text, fmt).date()
            except Exception:
                continue
        return date.today()

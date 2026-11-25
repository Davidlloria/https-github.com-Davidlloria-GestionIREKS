from __future__ import annotations

from dataclasses import dataclass
from typing import Any, cast
from uuid import uuid4
from datetime import date

from sqlalchemy import func
from sqlmodel import Session, select

from app.core.database import engine
from app.core.pagination import DEFAULT_PAGE_LIMIT
from app.models import AlmacenMovimiento, AlmacenStock, Cliente, Distribuidor, IngredienteIreks, InventarioCabecera, InventarioDetalle
from app.schemas.warehouse import (
    InventoryAdjustmentPayload,
    InventoryDetailRead,
    InventoryExportPayload as ApiInventoryExportPayload,
    InventoryHistoryListResponse,
    InventoryHeaderRead,
    WarehouseMovementListResponse,
    WarehouseMovementRead,
    WarehouseStockListResponse,
    WarehouseStockRead,
)


def _col(expr: object) -> Any:
    return cast(Any, expr)


@dataclass
class InventoryStockPayload:
    moves: list[AlmacenMovimiento]
    items: list[IngredienteIreks]


@dataclass
class InventoryHistoryDetailPayload:
    details: list[InventarioDetalle]
    items: list[IngredienteIreks]


@dataclass
class InventoryExportPayload:
    headers: list[InventarioCabecera]
    details: list[InventarioDetalle]
    items: list[IngredienteIreks]


def compute_current_stock_rows(moves: list[AlmacenMovimiento]) -> list[dict[str, Any]]:
    """Return positive lot balances; callers select the warehouse before grouping."""
    grouped: dict[tuple[str, str, date | None], dict[str, Any]] = {}
    for mov in moves:
        articulo_id = str(getattr(mov, "articulo_id", "") or "").strip()
        if not articulo_id:
            continue
        lote = str(getattr(mov, "articulo_lote", "") or "").strip()
        cad = getattr(mov, "articulo_caducidad", None)
        key = (articulo_id, lote, cad)
        row = grouped.setdefault(
            key,
            {
                "articulo_id": articulo_id,
                "lote": lote,
                "caducidad": cad,
                "cantidad": 0.0,
                "last_date": None,
            },
        )
        row["cantidad"] = float(row["cantidad"]) + float(getattr(mov, "cantidad", 0.0) or 0.0)
        mov_date = getattr(mov, "fecha_pedido", None)
        if mov_date is not None and (row["last_date"] is None or mov_date > row["last_date"]):
            row["last_date"] = mov_date
    return [row for row in grouped.values() if float(row.get("cantidad", 0.0) or 0.0) > 0]


class WarehouseInventoryService:
    def stock_summary_payload(
        self,
        almacen_id: str = "",
        *,
        limit: int = DEFAULT_PAGE_LIMIT,
        offset: int = 0,
    ) -> WarehouseStockListResponse:
        with Session(engine) as session:
            stmt = select(AlmacenStock)
            count_stmt = select(func.count()).select_from(AlmacenStock)
            if almacen_id:
                stmt = stmt.where(AlmacenStock.almacen_id == almacen_id)
                count_stmt = count_stmt.where(AlmacenStock.almacen_id == almacen_id)
            total_raw = session.exec(count_stmt).one()
            total = int(total_raw[0] if isinstance(total_raw, tuple) else total_raw)
            rows = list(
                session.exec(
                    stmt.order_by(AlmacenStock.almacen_id, AlmacenStock.articulo_id).offset(offset).limit(limit)
                )
            )
        return WarehouseStockListResponse(
            items=WarehouseStockRead.list_from_entities(rows),
            total=total,
            limit=limit,
            offset=offset,
        )

    def inventory_stock_payload(self, almacen_id: str = "") -> InventoryStockPayload:
        """Load the complete movement ledger for the desktop inventory count."""
        with Session(engine) as session:
            stmt = select(AlmacenMovimiento)
            if almacen_id:
                warehouse_ids = self._inventory_warehouse_ids(session, almacen_id)
                stmt = stmt.where(_col(AlmacenMovimiento.almacen_id).in_(warehouse_ids))
            moves = list(session.exec(stmt.order_by(_col(AlmacenMovimiento.id).desc())))
            return InventoryStockPayload(moves=moves, items=self._items_for_records(session, moves))

    @staticmethod
    def _inventory_warehouse_ids(session: Session, almacen_id: str) -> set[str]:
        warehouse_ids = {almacen_id}
        client = session.get(Cliente, almacen_id)
        if client is None or str(client.cliente_tipo or "").strip().casefold() != "distribuidor":
            return warehouse_ids
        linked_id = str(client.distribuidor_id or "").strip()
        if linked_id:
            warehouse_ids.add(linked_id)
            return warehouse_ids

        # Legacy distributor clients may not have an explicit link. Only accept
        # one exact, non-empty name match; never guess from a partial name.
        names = {
            str(value or "").strip().casefold()
            for value in (client.cliente_nombre_comercial, client.cliente_nombre_fiscal)
            if str(value or "").strip()
        }
        matches = {
            distributor.distribuidor_id
            for distributor in session.exec(select(Distribuidor))
            if names.intersection(
                str(value or "").strip().casefold()
                for value in (distributor.distribuidor_nombre_comercial, distributor.distribuidor_razon_social)
                if str(value or "").strip()
            )
        }
        if len(matches) == 1:
            warehouse_ids.update(matches)
        return warehouse_ids

    def stock_payload(
        self,
        almacen_id: str = "",
        *,
        limit: int = DEFAULT_PAGE_LIMIT,
        offset: int = 0,
    ) -> InventoryStockPayload:
        with Session(engine) as session:
            stmt = select(AlmacenMovimiento)
            if almacen_id:
                stmt = stmt.where(AlmacenMovimiento.almacen_id == almacen_id)
            moves = list(session.exec(stmt.order_by(_col(AlmacenMovimiento.id).desc()).offset(offset).limit(limit)))
            return InventoryStockPayload(moves=moves, items=self._items_for_records(session, moves))

    def movement_payload_serializable(
        self,
        almacen_id: str = "",
        *,
        limit: int = DEFAULT_PAGE_LIMIT,
        offset: int = 0,
    ) -> WarehouseMovementListResponse:
        with Session(engine) as session:
            count_stmt = select(func.count()).select_from(AlmacenMovimiento)
            if almacen_id:
                count_stmt = count_stmt.where(AlmacenMovimiento.almacen_id == almacen_id)
            total_raw = session.exec(count_stmt).one()
            total = int(total_raw[0] if isinstance(total_raw, tuple) else total_raw)
        payload = self.stock_payload(almacen_id, limit=limit, offset=offset)
        return WarehouseMovementListResponse(
            items=WarehouseMovementRead.list_from_entities(payload.moves),
            total=total,
            limit=limit,
            offset=offset,
        )

    def apply_adjustments(self, *, pending: list[dict[str, Any]], almacen_id: str, contador: str, aprobador: str) -> int:
        return self._persist_adjustments(pending=pending, almacen_id=almacen_id, contador=contador, aprobador=aprobador).lineas

    def apply_adjustments_from_payload(self, payload: InventoryAdjustmentPayload) -> InventoryHeaderRead:
        almacen_id = str(payload.almacen_id or "").strip()
        contador = str(payload.contador or "").strip()
        aprobador = str(payload.aprobador or "").strip()
        if not almacen_id:
            raise ValueError("Indica almacen_id.")
        if not contador or not aprobador:
            raise ValueError("Indica contador y aprobador.")

        today = date.today()
        pending: list[dict[str, Any]] = []
        for adjustment in payload.adjustments:
            articulo_id = str(adjustment.articulo_id or "").strip()
            if not articulo_id:
                raise ValueError("Todas las lineas deben indicar articulo_id.")
            teorico = float(adjustment.teorico_uds or 0.0)
            conteo = float(adjustment.conteo_uds or 0.0)
            diferencia = float(adjustment.diferencia_uds or 0.0)
            if abs(diferencia) < 0.0001:
                diferencia = conteo - teorico
            if abs(diferencia) < 0.0001:
                continue
            mov = AlmacenMovimiento(
                almacen_id=almacen_id,
                articulo_id=articulo_id,
                pedido_numero=f"INV-{today.strftime('%Y%m%d')}",
                pedido_albaran_numero="INV-AJUSTE",
                cantidad=diferencia,
                articulo_lote=str(adjustment.articulo_lote or "").strip(),
                articulo_caducidad=adjustment.articulo_caducidad,
                fecha_pedido=today,
                albaran_item_id=str(uuid4()),
            )
            pending.append(
                {
                    "mov": mov,
                    "articulo_id": articulo_id,
                    "articulo_lote": str(adjustment.articulo_lote or "").strip(),
                    "articulo_caducidad": adjustment.articulo_caducidad,
                    "teorico_uds": teorico,
                    "conteo_uds": conteo,
                    "diferencia_uds": diferencia,
                    "kg_ajuste": float(adjustment.kg_ajuste or 0.0),
                }
            )
        if not pending:
            raise ValueError("No hay diferencias para ajustar.")
        return self._persist_adjustments(pending=pending, almacen_id=almacen_id, contador=contador, aprobador=aprobador)

    def _persist_adjustments(
        self,
        *,
        pending: list[dict[str, Any]],
        almacen_id: str,
        contador: str,
        aprobador: str,
    ) -> InventoryHeaderRead:
        today = date.today()
        clean_almacen_id = str(almacen_id or "").strip()
        clean_contador = str(contador or "").strip()
        clean_aprobador = str(aprobador or "").strip()
        with Session(engine) as session:
            inv_id = str(uuid4())
            total_ajustes = 0
            for payload in pending:
                mov = payload["mov"]
                if not isinstance(mov, AlmacenMovimiento):
                    continue
                mov.pedido_numero = inv_id
                mov.pedido_albaran_numero = f"INV-AJUSTE|CONT:{clean_contador}|APROB:{clean_aprobador}"
                session.add(mov)
                if abs(float(getattr(mov, "cantidad", 0.0) or 0.0)) > 0.0001:
                    total_ajustes += 1
                session.add(
                    InventarioDetalle(
                        inventario_id=inv_id,
                        almacen_id=clean_almacen_id,
                        articulo_id=str(payload.get("articulo_id", "") or "").strip(),
                        articulo_lote=str(payload.get("articulo_lote", "") or "").strip(),
                        articulo_caducidad=payload.get("articulo_caducidad"),
                        teorico_uds=float(payload.get("teorico_uds", 0.0) or 0.0),
                        conteo_uds=float(payload.get("conteo_uds", 0.0) or 0.0),
                        diferencia_uds=float(payload.get("diferencia_uds", 0.0) or 0.0),
                        kg_ajuste=float(payload.get("kg_ajuste", 0.0) or 0.0),
                    )
                )
            session.add(
                header := InventarioCabecera(
                    inventario_id=inv_id,
                    almacen_id=clean_almacen_id,
                    fecha=today,
                    contador=clean_contador,
                    aprobador=clean_aprobador,
                    estado="aprobado",
                    lineas=len(pending),
                    ajustes=total_ajustes,
                )
            )
            session.commit()
            session.refresh(header)
            return InventoryHeaderRead.from_entity(header)

    def history(self, almacen_id: str = "", limit: int = 50, offset: int = 0) -> list[InventarioCabecera]:
        with Session(engine) as session:
            stmt = select(InventarioCabecera)
            if almacen_id:
                stmt = stmt.where(InventarioCabecera.almacen_id == almacen_id)
            return list(
                session.exec(
                    stmt.order_by(
                        _col(InventarioCabecera.fecha).desc(),
                        _col(InventarioCabecera.inventario_id).desc(),
                    ).offset(offset).limit(limit)
                )
            )

    def history_payload(self, almacen_id: str = "", limit: int = 50, offset: int = 0) -> InventoryHistoryListResponse:
        with Session(engine) as session:
            count_stmt = select(func.count()).select_from(InventarioCabecera)
            if almacen_id:
                count_stmt = count_stmt.where(InventarioCabecera.almacen_id == almacen_id)
            total_raw = session.exec(count_stmt).one()
            total = int(total_raw[0] if isinstance(total_raw, tuple) else total_raw)
        return InventoryHistoryListResponse(
            items=InventoryHeaderRead.list_from_entities(self.history(almacen_id, limit, offset)),
            total=total,
            limit=limit,
            offset=offset,
        )

    def history_detail(self, inventario_id: str) -> InventoryHistoryDetailPayload:
        with Session(engine) as session:
            detail_rows = list(
                session.exec(
                    select(InventarioDetalle)
                    .where(InventarioDetalle.inventario_id == inventario_id)
                    .order_by(_col(InventarioDetalle.id).asc())
                )
            )
            return InventoryHistoryDetailPayload(
                details=detail_rows,
                items=self._items_for_records(session, detail_rows),
            )

    def history_detail_payload(self, inventario_id: str) -> list[InventoryDetailRead]:
        return InventoryDetailRead.list_from_entities(self.history_detail(inventario_id).details)

    def export_payload(self, *, almacen_id: str = "", selected_id: str = "") -> InventoryExportPayload:
        with Session(engine) as session:
            head_stmt = select(InventarioCabecera)
            if almacen_id:
                head_stmt = head_stmt.where(InventarioCabecera.almacen_id == almacen_id)
            if selected_id:
                head_stmt = head_stmt.where(InventarioCabecera.inventario_id == selected_id)
            headers = list(
                session.exec(
                    head_stmt.order_by(
                        _col(InventarioCabecera.fecha).desc(),
                        _col(InventarioCabecera.inventario_id).desc(),
                    )
                )
            )
            inv_ids = [str(getattr(x, "inventario_id", "") or "").strip() for x in headers if str(getattr(x, "inventario_id", "") or "").strip()]
            details = (
                list(
                    session.exec(
                        select(InventarioDetalle)
                        .where(_col(InventarioDetalle.inventario_id).in_(inv_ids))
                        .order_by(_col(InventarioDetalle.inventario_id).asc(), _col(InventarioDetalle.id).asc())
                    )
                )
                if inv_ids
                else []
            )
            return InventoryExportPayload(headers=headers, details=details, items=self._items_for_records(session, details))

    def export_payload_serializable(self, *, almacen_id: str = "", selected_id: str = "") -> ApiInventoryExportPayload:
        payload = self.export_payload(almacen_id=almacen_id, selected_id=selected_id)
        return ApiInventoryExportPayload(
            headers=InventoryHeaderRead.list_from_entities(payload.headers),
            details=InventoryDetailRead.list_from_entities(payload.details),
        )

    def _items_for_records(self, session: Session, records: list[Any]) -> list[IngredienteIreks]:
        articulo_ids = sorted(
            {
                str(getattr(x, "articulo_id", "") or "").strip()
                for x in records
                if str(getattr(x, "articulo_id", "") or "").strip()
            }
        )
        if not articulo_ids:
            return []
        return list(session.exec(select(IngredienteIreks).where(_col(IngredienteIreks.articulo_id).in_(articulo_ids))))

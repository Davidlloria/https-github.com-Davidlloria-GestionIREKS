from __future__ import annotations

from dataclasses import dataclass, field
from contextlib import nullcontext
from datetime import date, datetime
from pathlib import Path
import re
from math import isfinite
from typing import Any, cast

from sqlmodel import Session, select

from app.core.database import engine
from app.models import (
    Albaran,
    AlbaranItem,
    AlmacenMovimiento,
    Factura,
    FacturaItem,
    IngredienteIreks,
    Pedido,
    PedidoIncidencia,
    PedidoItem,
    PedidoPendiente,
    TarifaPrecioIreks,
)
from app.services.order_document_import_flow_service import OrderDocumentImportFlowService
from app.services.order_document_parser import OrderDocumentParser
from app.services.warehouse_receipt_reversal_service import REVERSAL_PREFIX, has_receipt_reversal


@dataclass
class OrderDocumentImportResult:
    imported: int = 0
    errors: list[str] = field(default_factory=list)
    already_imported: bool = False
    message: str = ""


class OrderNotFoundError(ValueError):
    """Raised when an order id referenced by document import does not exist."""


class OrderDocumentImportService:
    def __init__(self, import_flow_service: OrderDocumentImportFlowService | None = None) -> None:
        self.import_flow_service = import_flow_service or OrderDocumentImportFlowService()

    def validate_albaran_dates(self, pedido, header, rows):
        dates = [header.get("albaran_fecha")] if header.get("albaran_fecha") else []
        dates.extend(row.get("albaran_fecha") for row in rows)
        for value in dates:
            delivery_date = self.parse_required_date(value, "albaran_fecha")
            if delivery_date < pedido.pedido_fecha:
                raise ValueError(
                    f"Importación detenida: albarán {delivery_date:%d/%m/%Y}, "
                    f"pedido {pedido.pedido_numero} del {pedido.pedido_fecha:%d/%m/%Y}. "
                    "El albarán es anterior al pedido y sus recepciones no podrán asignarse. "
                    "Revise la fecha del pedido y el documento antes de importar. No se ha guardado ningún cambio.")

    def preflight_albaran(self, pedido_id, header, rows):
        with Session(engine) as session:
            pedido = session.get(Pedido, pedido_id)
            if pedido is None:
                raise OrderNotFoundError("Pedido no encontrado.")
            self.validate_albaran_dates(pedido, header, rows)
            missing = []
            for row in rows:
                code = str(row.get("articulo_codigo") or "").strip()
                article = self.find_article_by_code(session, code, pedido_id=pedido_id)
                if article is None:
                    missing.append(code or "Sin código")
            return sorted(set(missing))

    def import_albaran_pdf(self, pedido_id: str, source: Path) -> OrderDocumentImportResult:
        header, rows = OrderDocumentParser.parse_albaran_pdf(source)
        return self.import_albaran(pedido_id, header, rows)

    def import_factura_pdf(self, pedido_id: str, source: Path) -> OrderDocumentImportResult:
        header, rows = OrderDocumentParser.parse_facturas_pdf(source)
        enriched_rows = self.enrich_factura_rows_from_tarifa(rows)
        return self.import_facturas_with_albaranes(pedido_id, header, enriched_rows)

    def _facturas_plan(self, session: Session, pedido_id: str, header, rows, *, defer_net=False):
        pedido = session.get(Pedido, pedido_id)
        if pedido is None:
            raise OrderNotFoundError("Pedido no encontrado.")
        if not str(pedido.almacen_id or "").strip():
            raise ValueError("El pedido no tiene almacén.")
        if not rows:
            raise ValueError("No hay líneas de factura para importar.")
        groups = {}
        for row in rows:
            number = str(row.get("factura_numero") or header.get("factura_numero") or "").strip()
            if not number or "," in number:
                raise ValueError("Cada línea debe identificar una única factura.")
            metadata = dict(row.get("_factura_header") or header)
            metadata.update({key: row[key] for key in (
                "factura_fecha", "albaran_numero", "factura_referencia") if key in row})
            metadata["factura_numero"] = number
            if number not in groups:
                groups[number] = {"header": metadata, "rows": []}
            group = groups[number]
            if any(str(group["header"].get(key) or "").strip() != str(metadata.get(key) or "").strip()
                   for key in ("factura_fecha", "albaran_numero")):
                raise ValueError(f"La factura {number} contiene fechas o albaranes contradictorios.")
            group["rows"].append(dict(row, **{key: metadata.get(key, "") for key in (
                "factura_numero", "factura_fecha", "albaran_numero", "factura_referencia")}))

        def existing(model, field, number):
            matches = [document for document in session.exec(select(model).where(field == number))
                       if document.pedido_id == pedido_id or document.almacen_id == pedido.almacen_id]
            if len(matches) > 1 or any(document.pedido_id != pedido_id or document.almacen_id != pedido.almacen_id
                                      for document in matches):
                raise ValueError(f"Documento {number}: coincidencia ambigua o asociada a otro pedido del almacén.")
            return matches[0] if matches else None

        deliveries = {}
        for number, group in groups.items():
            metadata = group["header"]
            invoice_date = self.parse_required_date(metadata.get("factura_fecha"), "factura_fecha")
            delivery_number = str(metadata.get("albaran_numero") or "").strip()
            if not delivery_number:
                raise ValueError(f"La factura {number} no identifica su albarán.")
            invoice = existing(Factura, Factura.factura_numero, number)
            if invoice is not None and (invoice.factura_fecha != invoice_date
                    or str(invoice.albaran_numero or "").strip() != delivery_number):
                raise ValueError(f"La factura {number} existente no coincide en fecha o albarán.")
            group["exists"] = invoice is not None
            if delivery_number not in deliveries:
                delivery = existing(Albaran, Albaran.albaran_numero, delivery_number)
                deliveries[delivery_number] = {"exists": delivery is not None, "rows": [],
                    "header": {"albaran_numero": delivery_number, "albaran_fecha": invoice_date.isoformat()}}
            delivery = deliveries[delivery_number]
            if not delivery["exists"]:
                if delivery["header"]["albaran_fecha"] != invoice_date.isoformat():
                    raise ValueError(f"El albarán {delivery_number} tiene facturas con fechas distintas; revisa los documentos.")
                self.validate_albaran_dates(pedido, delivery["header"], [])
            for row in group["rows"]:
                if not group["exists"] or not delivery["exists"]:
                    code = str(row.get("articulo_codigo") or "").strip()
                    if not code or self.find_article_by_code(session, code, pedido_id=pedido_id) is None:
                        raise ValueError(f"Producto sin correspondencia: {code or 'sin código'}.")
                    qty = OrderDocumentParser.parse_decimal_es(row.get("articulo_cantidad"), 0.0)
                    if not isfinite(qty) or qty <= 0:
                        raise ValueError(f"Cantidad no válida para {code}. Revisa la factura.")
                    if not group["exists"]:
                        values = [OrderDocumentParser.parse_decimal_es(row.get(field), -1) for field in
                                  ("articulo_kilos", "precio_unitario", "dto_pct", "total_linea")]
                        if any(not isfinite(value) or value < 0 for value in values) or values[2] > 100:
                            raise ValueError(f"Importes o descuento no válidos para {code}.")
                        kilos, price, discount, total = values
                        if abs(kilos * price * (1 - discount / 100) - total) > 0.03:
                            raise ValueError(f"El importe de {code} no coincide con sus cantidades y precio.")
                    if not delivery["exists"] and (not str(row.get("articulo_lote") or "").strip()
                            or self.parse_optional_date(row.get("articulo_caducidad")) is None):
                        raise ValueError(f"Falta lote o caducidad para crear el albarán: {code}.")
                delivery["rows"].append(dict(row, **delivery["header"]))
            if not defer_net and not group["exists"] and str(metadata.get("importe_neto") or "").strip():
                net = OrderDocumentParser.parse_decimal_es(metadata["importe_neto"], -1)
                total = sum(OrderDocumentParser.parse_decimal_es(row.get("total_linea"), 0) for row in group["rows"])
                if not isfinite(net) or net < 0 or abs(net - total) > 0.02:
                    raise ValueError(f"La factura {number} no cuadra con su importe neto; revisa sus líneas.")
        return groups, deliveries

    @staticmethod
    def _facturas_plan_message(groups, deliveries):
        lines = [f"Factura {number}: {'ya importada; se omite' if group['exists'] else 'se importará'}"
                 for number, group in groups.items()]
        lines.extend(f"Albarán {number}: " + ("existente; se conserva sin cambios" if group["exists"] else
                     f"se creará con {len(group['rows'])} líneas; fecha {group['header']['albaran_fecha']}")
                     for number, group in deliveries.items())
        recovered = sum(bool(row.get("_numeric_recovered")) for group in groups.values() for row in group["rows"])
        if recovered:
            lines.append(f"Revisar {recovered} líneas con cifras recuperadas mediante OCR o cálculo de importes.")
        return "\n".join(lines)

    def preview_facturas_with_albaranes(self, pedido_id, header, rows) -> str:
        with Session(engine) as session:
            return self._facturas_plan_message(*self._facturas_plan(session, pedido_id, header, rows))

    def import_facturas_with_albaranes(self, pedido_id, header, rows) -> OrderDocumentImportResult:
        with Session(engine) as session:
            # Serialize duplicate checks and writes, including simultaneous local imports.
            session.connection().exec_driver_sql("BEGIN IMMEDIATE")
            groups, deliveries = self._facturas_plan(session, pedido_id, header, rows)
            result = self.apply_invoice_plan(session, pedido_id, groups, deliveries)
            session.commit()
        return result

    def apply_invoice_plan(self, session, pedido_id, groups, deliveries, *, reviewed=False):
        result = OrderDocumentImportResult()
        for group in deliveries.values():
            if not group["exists"]:
                self.import_albaran(pedido_id, group["header"], group["rows"], _session=session)
        for group in groups.values():
            if not group["exists"]:
                imported = self.import_factura(pedido_id, group["header"], group["rows"], _session=session, reviewed=reviewed)
                result.imported += imported.imported
        result.already_imported = all(group["exists"] for group in (*groups.values(), *deliveries.values()))
        result.message = self._facturas_plan_message(groups, deliveries).replace("se importará", "importada").replace(
            "se creará", "creado")
        return result

    def list_facturas(self, pedido_id: str) -> list[Factura]:
        clean_pedido_id = str(pedido_id or "").strip()
        if not clean_pedido_id:
            return []
        with Session(engine) as session:
            return list(
                session.exec(
                    select(Factura)
                    .where(Factura.pedido_id == clean_pedido_id)
                    .order_by(Factura.factura_fecha.desc(), Factura.factura_numero)
                )
            )

    def list_factura_items(
        self,
        pedido_id: str,
        factura_id: str = "",
    ) -> tuple[list[tuple[FacturaItem, IngredienteIreks | None]], dict[str, bool]]:
        clean_pedido_id = str(pedido_id or "").strip()
        clean_factura_id = str(factura_id or "").strip()
        if not clean_pedido_id:
            return [], {}
        price_discrepancy_by_item: dict[str, bool] = {}
        with Session(engine) as session:
            query = (
                select(FacturaItem, IngredienteIreks)
                .outerjoin(IngredienteIreks, cast(Any, IngredienteIreks.articulo_id == FacturaItem.articulo_id))
                .where(FacturaItem.pedido_id == clean_pedido_id)
            )
            if clean_factura_id:
                query = query.where(FacturaItem.factura_id == clean_factura_id)
            rows = list(session.exec(query.order_by(FacturaItem.item_id)))
            for item, article in rows:
                item_id = str(getattr(item, "item_id", "") or "").strip()
                articulo_id = str(getattr(item, "articulo_id", "") or "").strip()
                if not item_id or article is None or not articulo_id:
                    continue
                formato_kg = float(getattr(article, "articulo_envase_peso_total", 0.0) or 0.0)
                tarifa_price = self.find_tarifa_price(
                    session,
                    articulo_id,
                    self.parse_date(getattr(item, "factura_fecha", None)).year,
                    formato_kg,
                )
                stored_price = float(getattr(item, "precio_unitario", 0.0) or 0.0)
                price_discrepancy_by_item[item_id] = tarifa_price > 0 and stored_price > 0 and abs(tarifa_price - stored_price) > 0.01
        return rows, price_discrepancy_by_item

    def get_factura_item(self, item_id: str) -> FacturaItem | None:
        clean_item_id = str(item_id or "").strip()
        if not clean_item_id:
            return None
        with Session(engine) as session:
            return session.get(FacturaItem, clean_item_id)

    def update_factura_item(self, item_id: str, payload: dict[str, Any]) -> None:
        clean_item_id = str(item_id or "").strip()
        if not clean_item_id:
            raise ValueError("Línea de factura no válida.")
        with Session(engine) as session:
            item = session.get(FacturaItem, clean_item_id)
            if item is None:
                raise ValueError("Línea de factura no encontrada.")
            for field_name, value in payload.items():
                setattr(item, field_name, value)
            session.add(item)
            factura = session.get(Factura, str(getattr(item, "factura_id", "") or "").strip())
            if factura is not None:
                factura.factura_numero = str(payload.get("factura_numero") or "").strip()
                factura.factura_fecha = payload["factura_fecha"]
                factura.albaran_numero = str(payload.get("albaran_numero") or "").strip()
                session.add(factura)
            session.commit()

    def delete_factura(self, pedido_id: str, factura_id: str) -> None:
        clean_pedido_id = str(pedido_id or "").strip()
        clean_factura_id = str(factura_id or "").strip()
        if not clean_pedido_id or not clean_factura_id:
            raise ValueError("Factura no válida.")
        with Session(engine) as session:
            factura = session.get(Factura, clean_factura_id)
            if factura is None:
                raise ValueError("Factura no encontrada.")
            factura_numero = str(getattr(factura, "factura_numero", "") or "").strip()
            items = list(session.exec(select(FacturaItem).where(FacturaItem.factura_id == clean_factura_id)))
            for item in items:
                session.delete(item)
            session.delete(factura)
            pedido = session.get(Pedido, clean_pedido_id)
            if pedido is not None and factura_numero and str(getattr(pedido, "pedido_factura_numero", "") or "").strip() == factura_numero:
                remaining = session.exec(
                    select(Factura).where(Factura.pedido_id == clean_pedido_id, Factura.factura_id != clean_factura_id)
                ).first()
                pedido.pedido_factura_numero = str(getattr(remaining, "factura_numero", "") or "").strip() if remaining else ""
                session.add(pedido)
            session.commit()

    def delete_albaran(self, pedido_id: str, albaran_id: str) -> None:
        clean_pedido_id = str(pedido_id or "").strip()
        clean_albaran_id = str(albaran_id or "").strip()
        if not clean_pedido_id or not clean_albaran_id:
            raise ValueError("Albaran no valido.")
        with Session(engine) as session:
            albaran = session.get(Albaran, clean_albaran_id)
            if albaran is None or str(getattr(albaran, "pedido_id", "") or "").strip() != clean_pedido_id:
                raise ValueError("Albaran no encontrado.")
            pedido = session.get(Pedido, clean_pedido_id)
            if pedido is None:
                raise ValueError("Pedido no encontrado.")

            items = list(session.exec(select(AlbaranItem).where(AlbaranItem.albaran_id == clean_albaran_id)))
            item_ids = [str(item.item_id or "").strip() for item in items if str(item.item_id or "").strip()]
            if item_ids and session.exec(
                select(PedidoIncidencia).where(PedidoIncidencia.albaran_item_id.in_(item_ids))
            ).first() is not None:
                raise ValueError("No se puede eliminar el albarán porque tiene incidencias registradas.")
            for item in items:
                self._delete_albaran_item_movements(session, item)
                session.delete(item)
            if not items:
                self._delete_legacy_albaran_movements(session, pedido, albaran)
            albaran_numero = str(getattr(albaran, "albaran_numero", "") or "").strip()
            session.delete(albaran)
            session.flush()
            self._sync_pedido_albaran_numero_after_delete(session, pedido, albaran_numero)
            session.flush()
            self.rebuild_order_pendientes(session, clean_pedido_id, clean_albaran_id)

    def delete_albaran_item(self, albaran_item_id: str) -> None:
        clean_item_id = str(albaran_item_id or "").strip()
        if not clean_item_id:
            raise ValueError("Linea de albaran no valida.")
        with Session(engine) as session:
            item = session.get(AlbaranItem, clean_item_id)
            if item is None:
                raise ValueError("Linea de albaran no encontrada.")
            if session.exec(
                select(PedidoIncidencia).where(PedidoIncidencia.albaran_item_id == clean_item_id)
            ).first() is not None:
                raise ValueError("No se puede eliminar la línea porque tiene incidencias registradas.")
            pedido_id = str(getattr(item, "pedido_id", "") or "").strip()
            albaran_id = str(getattr(item, "albaran_id", "") or "").strip()
            if not pedido_id or not albaran_id:
                raise ValueError("Linea de albaran sin pedido/albaran relacionado.")
            albaran = session.get(Albaran, albaran_id)
            pedido = session.get(Pedido, pedido_id)
            self._delete_albaran_item_movements(session, item)
            session.delete(item)
            session.flush()

            remaining = session.exec(select(AlbaranItem).where(AlbaranItem.albaran_id == albaran_id)).first()
            if remaining is None and albaran is not None:
                albaran_numero = str(getattr(albaran, "albaran_numero", "") or "").strip()
                session.delete(albaran)
                session.flush()
                if pedido is not None:
                    self._sync_pedido_albaran_numero_after_delete(session, pedido, albaran_numero)
                    session.flush()
            self.rebuild_order_pendientes(session, pedido_id, albaran_id)

    def repair_albaran_item_mappings_for_order(self, pedido_id: str, albaran_id: str = "") -> None:
        with Session(engine) as session:
            self.repair_albaran_item_mappings(session, pedido_id, albaran_id)

    def is_albaran_item_pending(self, albaran_item_id: str) -> bool:
        clean_item_id = str(albaran_item_id or "").strip()
        if not clean_item_id:
            return False
        with Session(engine) as session:
            row = session.get(AlbaranItem, clean_item_id)
            if row is None:
                return False
            article = session.get(IngredienteIreks, str(getattr(row, "articulo_id", "") or "").strip())
        return self.article_mapping_pending(article)

    @staticmethod
    def article_mapping_pending(article: IngredienteIreks | None) -> bool:
        if article is None:
            return True
        descripcion = str(getattr(article, "articulo_descripcion", "") or "").strip().lower()
        if not descripcion or descripcion.startswith("pendiente"):
            return True
        for field_name in ("fabricante_id", "articulo_envase_id", "articulo_familia_id", "articulo_subfamilia_id"):
            if not str(getattr(article, field_name, "") or "").strip():
                return True
        return False

    def confirm_physical_receipt(self, item_id: str, received_on: date) -> bool:
        with Session(engine) as session:
            session.connection().exec_driver_sql("BEGIN IMMEDIATE")
            item = session.get(AlbaranItem, item_id)
            if item is None:
                raise ValueError("Línea de albarán no encontrada.")
            if not item.recepcion_fisica_pendiente:
                return False
            return self._post_physical_receipt(session, [item], received_on, {})

    def confirm_delivery(self, pedido_id: str, albaran_id: str, received_on: date,
                         corrections: dict[str, float]) -> bool:
        """Confirm all remaining lines in one transaction."""
        with Session(engine) as session:
            session.connection().exec_driver_sql("BEGIN IMMEDIATE")
            delivery = session.get(Albaran, albaran_id)
            if delivery is None or delivery.pedido_id != pedido_id:
                raise ValueError("Selecciona un albarán de este pedido.")
            lines = list(session.exec(select(AlbaranItem).where(
                AlbaranItem.albaran_id == albaran_id,
                AlbaranItem.pedido_id == pedido_id,
                AlbaranItem.recepcion_fisica_pendiente == True,  # noqa: E712
            )))
            if not lines:
                return False
            if corrections.keys() - {line.item_id for line in lines}:
                raise ValueError("Las líneas pendientes han cambiado. Vuelve a abrir la recepción.")
            return self._post_physical_receipt(session, lines, received_on, corrections)

    def _post_physical_receipt(self, session: Session, lines: list[AlbaranItem],
                               received_on: date, corrections: dict[str, float]) -> bool:
        pedido = session.get(Pedido, lines[0].pedido_id)
        if pedido is None or not pedido.almacen_id:
            raise ValueError("El pedido no tiene almacén.")
        for item in lines:
            existing = session.exec(select(AlmacenMovimiento.id).where(
                ((AlmacenMovimiento.albaran_item_id == item.item_id) &
                 ~has_receipt_reversal() &
                 ~AlmacenMovimiento.pedido_albaran_numero.startswith(REVERSAL_PREFIX)) |
                ((AlmacenMovimiento.almacen_id == pedido.almacen_id) &
                 (AlmacenMovimiento.pedido_albaran_numero == item.albaran_numero) &
                 (AlmacenMovimiento.albaran_item_id == "")),
            )).first()
            if existing is not None:
                raise ValueError("El albarán tiene entradas previas incompatibles con la recepción pendiente.")
            if received_on < item.albaran_fecha or received_on > date.today():
                raise ValueError("La recepción debe estar entre la fecha del albarán y hoy.")
            quantity = corrections.get(item.item_id, item.articulo_cantidad)
            if (not isfinite(quantity) or quantity < 0
                    or not isfinite(item.articulo_cantidad) or item.articulo_cantidad <= 0):
                raise ValueError(f"Cantidad inválida para {item.articulo_codigo}, lote {item.articulo_lote}.")
            if quantity > 0:
                product = session.exec(select(IngredienteIreks.id).where(
                    IngredienteIreks.articulo_id == item.articulo_id,
                )).first()
                if product is None:
                    raise ValueError(f"Identifica el artículo {item.articulo_codigo} antes de confirmar.")
                session.add(AlmacenMovimiento(
                    almacen_id=pedido.almacen_id,
                    articulo_id=item.articulo_id,
                    pedido_numero=pedido.pedido_numero,
                    pedido_albaran_numero=item.albaran_numero,
                    cantidad=quantity,
                    articulo_lote=item.articulo_lote,
                    articulo_caducidad=item.articulo_caducidad,
                    fecha_pedido=received_on,
                    albaran_item_id=item.item_id,
                ))
            if quantity != item.articulo_cantidad:
                item.cantidad_recibida_confirmada = quantity
            item.fecha_recepcion_fisica = received_on
            item.recepcion_fisica_pendiente = False
            session.add(item)
        if corrections:
            from app.services.order_receipt_assignment_service import sync_receipt_pending
            session.flush()
            sync_receipt_pending(session, pedido.pedido_id)
        session.commit()
        return True

    def import_albaran(
        self,
        pedido_id: str,
        preview_header: dict[str, str],
        mapped_rows: list[dict[str, Any]],
        *, _session: Session | None = None,
    ) -> OrderDocumentImportResult:
        result = OrderDocumentImportResult()
        imported_rows = 0

        with (nullcontext(_session) if _session is not None else Session(engine)) as session:
            pedido = session.get(Pedido, pedido_id)
            if pedido is None:
                raise OrderNotFoundError("El pedido seleccionado ya no existe.")

            self.validate_albaran_dates(pedido, preview_header, mapped_rows)
            clean_pedido_id = str(pedido.pedido_id or "").strip()
            gate = self.import_flow_service.resolve_albaran_gate(
                pedido_id=clean_pedido_id,
                preview_header=preview_header,
                find_existing_albaran=lambda _pedido_id, albaran_numero: session.exec(
                    select(Albaran).where(
                        Albaran.pedido_id == clean_pedido_id,
                        Albaran.albaran_numero == albaran_numero,
                    )
                ).first(),
                repair_existing_albaran=lambda existing_albaran_id: self._reimport_albaran(
                    session,
                    clean_pedido_id,
                    existing_albaran_id,
                    mapped_rows,
                ),
            )
            if gate.already_imported:
                result.already_imported = True
                result.message = gate.message
                return result

            albaran_header: Albaran | None = None

            def create_row(payload: dict[str, Any]) -> None:
                nonlocal albaran_header, imported_rows
                articulo_codigo = str(payload.get("articulo_codigo") or "").strip()
                if not articulo_codigo:
                    raise ValueError("Campo obligatorio vacio: articulo_codigo")
                albaran_numero = str(payload.get("albaran_numero") or "").strip()
                if not albaran_numero:
                    raise ValueError("Campo obligatorio vacio: albaran_numero")
                albaran_fecha = self.parse_required_date(payload.get("albaran_fecha"), "albaran_fecha")
                pedido_numero_raw = str(payload.get("pedido_numero") or "").strip()
                lote = str(payload.get("articulo_lote") or "").strip()
                caducidad = self.parse_optional_date(payload.get("articulo_caducidad"))
                qty_raw = payload.get("articulo_cantidad")
                kilos_raw = payload.get("articulo_kilos")
                qty_from_file = self.parse_float(qty_raw, default=0.0) if str(qty_raw or "").strip() else 0.0
                kilos_from_file = self.parse_float(kilos_raw, default=0.0) if str(kilos_raw or "").strip() else 0.0

                article = self.find_article_by_code(session, articulo_codigo, pedido_id=pedido_id)
                articulo_id = str(getattr(article, "articulo_id", "") or "").strip() if article else ""

                if albaran_header is None:
                    albaran_header = Albaran(
                        almacen_id=str(pedido.almacen_id or "").strip(),
                        pedido_id=str(pedido.pedido_id or "").strip(),
                        albaran_numero=albaran_numero,
                        albaran_fecha=albaran_fecha,
                    )
                    session.add(albaran_header)
                    if pedido_numero_raw and pedido_numero_raw not in {"0", "0.0"}:
                        cadelsa_provisional = (
                            str(pedido.pedido_numero or "").startswith("CAD-")
                            and str(getattr(pedido, "pedido_ref", "") or "").startswith(("CADELSA-PDF:", "CADELSA-XLSX:"))
                        )
                        pedido.pedido_numero = pedido_numero_raw
                        if cadelsa_provisional:
                            for item in session.exec(select(PedidoItem).where(PedidoItem.pedido_id == pedido.pedido_id)):
                                item.pedido_numero = pedido_numero_raw
                                session.add(item)
                    if not str(pedido.pedido_albaran_numero or "").strip():
                        pedido.pedido_albaran_numero = albaran_numero
                    session.add(pedido)
                    session.flush()
                else:
                    if str(albaran_header.albaran_numero or "").strip() != albaran_numero:
                        raise ValueError("El archivo contiene mas de un albaran_numero")
                    if pedido_numero_raw and pedido_numero_raw not in {"0", "0.0"}:
                        if str(pedido.pedido_numero or "").strip() and str(pedido.pedido_numero or "").strip() != pedido_numero_raw:
                            raise ValueError("El archivo contiene mas de un numero de pedido")

                qty_from_items = session.exec(
                    select(PedidoItem).where(PedidoItem.pedido_id == pedido.pedido_id, PedidoItem.articulo_id == articulo_id)
                ).all()
                qty_items_sum = sum(float(getattr(x, "articulo_cantidad", 0.0) or 0.0) for x in qty_from_items)
                qty_from_kilos = 0.0
                envase_peso_total = float(getattr(article, "articulo_envase_peso_total", 0.0) or 0.0) if article else 0.0
                if kilos_from_file > 0 and envase_peso_total > 0:
                    qty_from_kilos = kilos_from_file / envase_peso_total
                cantidad = qty_from_file if qty_from_file > 0 else (qty_from_kilos if qty_from_kilos > 0 else qty_items_sum)
                if cantidad <= 0:
                    raise ValueError(f"No se pudo resolver cantidad para articulo_id: {articulo_id}")

                albaran_item = AlbaranItem(
                    pedido_id=str(pedido.pedido_id or "").strip(),
                    albaran_id=str(albaran_header.albaran_id or "").strip(),
                    albaran_numero=str(albaran_header.albaran_numero or "").strip(),
                    albaran_fecha=albaran_fecha,
                    articulo_codigo=articulo_codigo,
                    articulo_id=articulo_id,
                    articulo_cantidad=float(cantidad),
                    recepcion_fisica_pendiente=True,
                    articulo_lote=lote,
                    articulo_caducidad=caducidad,
                )
                session.add(albaran_item)
                session.flush()
                from app.services.order_receipt_assignment_service import track_receipt
                track_receipt(session, albaran_item)
                session.commit() if _session is None else session.flush()
                imported_rows += 1

            for idx, payload in enumerate(mapped_rows, start=2):
                try:
                    self.validate_required_fields(payload, ["albaran_numero", "albaran_fecha", "articulo_codigo"])
                    create_row(payload)
                    result.imported += 1
                except Exception as exc:
                    if _session is not None:
                        raise
                    result.errors.append(f"Fila {idx}: {exc}")
            if imported_rows == 0 and albaran_header is not None:
                session.delete(albaran_header)
                session.commit() if _session is None else session.flush()
            if imported_rows > 0 and albaran_header is not None:
                from app.services.order_receipt_assignment_service import automate_receipts
                automate_receipts(session, clean_pedido_id)
                session.commit() if _session is None else session.flush()
                self.rebuild_order_pendientes(
                    session,
                    str(pedido.pedido_id or "").strip(),
                    str(albaran_header.albaran_id or "").strip(),
                    **({"commit": False} if _session is not None else {}),
                )
        return result

    def _reimport_albaran(self, session: Session, pedido_id: str, albaran_id: str,
                         mapped_rows: list[dict[str, Any]]) -> None:
        """Keep line identities and decisions when refreshing an existing delivery."""
        from app.models import PedidoRecepcionRevision, PedidoRecepcionCambio
        from app.services.order_receipt_assignment_service import track_receipt
        import json

        header, changes = self.plan_albaran_update(session, albaran_id, mapped_rows)
        for item, values in changes:
            track_receipt(session, item)
            review = session.get(PedidoRecepcionRevision, item.item_id)
            review.version += 1
            review.estado = "pendiente"
            session.add(review)
            for key, value in values.items():
                setattr(item, key, value)
            session.add(item)
            session.add(PedidoRecepcionCambio(albaran_item_id=item.item_id, detalle=json.dumps({
                "tipo": "Datos actualizados: requiere revisión", "despues": [], "excedente": 0,
            })))
        if changes:
            header.albaran_fecha = changes[0][1]["albaran_fecha"]
            session.add(header)
            from app.services.order_receipt_assignment_service import sync_receipt_pending
            sync_receipt_pending(session, pedido_id)
            session.commit()
        self.repair_albaran_item_mappings(session, pedido_id, albaran_id)

    def plan_albaran_update(self, session: Session, albaran_id: str, mapped_rows: list[dict[str, Any]]):
        """Match delivery lines and check protected receipts without changing them."""
        header = session.get(Albaran, albaran_id)
        existing = list(session.exec(select(AlbaranItem).where(AlbaranItem.albaran_id == albaran_id)
                                     .order_by(AlbaranItem.item_id)))
        if header is None or len(existing) != len(mapped_rows):
            raise ValueError("El albarán ya existe y ha cambiado su número de líneas. Revisa el documento antes de sustituirlo.")
        pedido_id = header.pedido_id
        remaining = list(existing)
        pairs = []
        unmatched = []
        for payload in mapped_rows:
            code = str(payload.get("articulo_codigo") or "").strip()
            lot = str(payload.get("articulo_lote") or "").strip()
            matches = [row for row in remaining if row.articulo_codigo == code and row.articulo_lote == lot]
            if len(matches) > 1:
                raise ValueError("Hay líneas repetidas sin una identificación única. Revisa el albarán antes de sustituirlo.")
            if matches:
                item = matches[0]
                remaining.remove(item)
                pairs.append((item, payload))
            else:
                unmatched.append(payload)
        if len(unmatched) > 1:
            raise ValueError("Han cambiado varias referencias sin correspondencia única. Revisa el albarán antes de sustituirlo.")
        pairs.extend(zip(remaining, unmatched))
        changes = []
        for item, payload in pairs:
            self.validate_required_fields(payload, ["albaran_numero", "albaran_fecha", "articulo_codigo"])
            if str(payload["albaran_numero"]).strip() != header.albaran_numero:
                raise ValueError("El archivo contiene más de un albarán.")
            code = str(payload["articulo_codigo"]).strip()
            article = self.find_article_by_code(session, code, pedido_id=pedido_id)
            quantity = self.parse_float(payload.get("articulo_cantidad"), 0)
            weight = float(getattr(article, "articulo_envase_peso_total", 0) or 0)
            if quantity <= 0 and weight > 0:
                quantity = self.parse_float(payload.get("articulo_kilos"), 0) / weight
            from math import isfinite
            if not isfinite(quantity) or quantity <= 0:
                raise ValueError("La reimportación requiere una cantidad recibida válida en cada línea.")
            values = dict(articulo_codigo=code, articulo_id=article.articulo_id if article else "",
                articulo_cantidad=quantity, albaran_fecha=self.parse_required_date(payload["albaran_fecha"], "albaran_fecha"),
                articulo_lote=str(payload.get("articulo_lote") or "").strip(),
                articulo_caducidad=self.parse_optional_date(payload.get("articulo_caducidad")))
            if any(getattr(item, key) != value for key, value in values.items()):
                changes.append((item, values))
        if len({self.parse_required_date(p["albaran_fecha"], "albaran_fecha") for p in mapped_rows}) > 1:
            raise ValueError("El archivo contiene más de una fecha de albarán.")
        for item, values in changes:
            from app.models import PedidoFaltante
            if session.exec(select(PedidoFaltante).where(
                    (PedidoFaltante.albaran_item_id == item.item_id) |
                    (PedidoFaltante.reposicion_item_id == item.item_id))).first():
                raise ValueError("La línea tiene un faltante o una reposición vinculada. Se conserva el documento original.")
            if not item.recepcion_fisica_pendiente:
                raise ValueError("La línea ya está contabilizada o es histórica. Revisa la recepción antes de cambiarla.")
            if session.exec(select(AlmacenMovimiento.id).where(
                AlmacenMovimiento.albaran_item_id == item.item_id,
                AlmacenMovimiento.pedido_albaran_numero.startswith(REVERSAL_PREFIX),
            )).first() is not None:
                raise ValueError("Conserva la línea original de la recepción revertida.")
        return header, changes

    def import_factura(
        self,
        pedido_id: str,
        preview_header: dict[str, str],
        mapped_rows: list[dict[str, Any]],
        *, _session: Session | None = None, reviewed=False,
    ) -> OrderDocumentImportResult:
        result = OrderDocumentImportResult()
        imported_rows = 0

        with (nullcontext(_session) if _session is not None else Session(engine)) as session:
            pedido = session.get(Pedido, pedido_id)
            if pedido is None:
                raise OrderNotFoundError("El pedido seleccionado ya no existe.")

            clean_pedido_id = str(pedido.pedido_id or "").strip()
            gate = self.import_flow_service.resolve_factura_gate(
                pedido_id=clean_pedido_id,
                preview_header=preview_header,
                find_existing_factura=lambda _pedido_id, factura_numero: session.exec(
                    select(Factura).where(
                        Factura.pedido_id == clean_pedido_id,
                        Factura.factura_numero == factura_numero,
                    )
                ).first(),
            )
            if gate.already_imported:
                result.already_imported = True
                result.message = gate.message
                return result

            factura_header: Factura | None = None

            def create_row(payload: dict[str, Any]) -> None:
                nonlocal factura_header, imported_rows
                articulo_codigo = str(payload.get("articulo_codigo") or "").strip()
                if not articulo_codigo:
                    raise ValueError("Campo obligatorio vacio: articulo_codigo")
                factura_numero = str(payload.get("factura_numero") or "").strip()
                if not factura_numero:
                    raise ValueError("Campo obligatorio vacio: factura_numero")
                factura_fecha = self.parse_required_date(payload.get("factura_fecha"), "factura_fecha")
                albaran_numero = str(payload.get("albaran_numero") or "").strip()
                factura_referencia = str(payload.get("factura_referencia") or "").strip()
                article = self.find_article_by_code(session, articulo_codigo, pedido_id=pedido_id)
                articulo_id = str(getattr(article, "articulo_id", "") or "").strip() if article else ""

                if factura_header is None:
                    factura_header = Factura(
                        almacen_id=str(pedido.almacen_id or "").strip(),
                        pedido_id=str(pedido.pedido_id or "").strip(),
                        factura_numero=factura_numero,
                        factura_fecha=factura_fecha,
                        albaran_numero=albaran_numero,
                        factura_referencia=factura_referencia,
                        total_kilos=OrderDocumentParser.parse_decimal_es(preview_header.get("total_kilos"), 0.0),
                        importe_neto=OrderDocumentParser.parse_decimal_es(preview_header.get("importe_neto"), 0.0),
                        total_factura=OrderDocumentParser.parse_decimal_es(preview_header.get("total_factura"), 0.0),
                    )
                    session.add(factura_header)
                    if not str(pedido.pedido_factura_numero or "").strip():
                        pedido.pedido_factura_numero = factura_numero
                    if albaran_numero and not str(pedido.pedido_albaran_numero or "").strip():
                        pedido.pedido_albaran_numero = albaran_numero
                    session.add(pedido)
                    session.flush()
                else:
                    if str(factura_header.factura_numero or "").strip() != factura_numero:
                        raise ValueError("El archivo contiene mas de un factura_numero")
                    if albaran_numero and str(factura_header.albaran_numero or "").strip() != albaran_numero:
                        raise ValueError("El archivo contiene mas de un albaran_numero")

                uds = OrderDocumentParser.parse_decimal_es(payload.get("articulo_cantidad"), 0.0)
                envase = OrderDocumentParser.parse_decimal_es(payload.get("articulo_envase"), 0.0)
                kilos = OrderDocumentParser.parse_decimal_es(payload.get("articulo_kilos"), 0.0)
                if kilos <= 0 and uds > 0 and envase > 0:
                    kilos = uds * envase
                pdf_price = OrderDocumentParser.parse_decimal_es(payload.get("precio_unitario"), 0.0)
                dto = OrderDocumentParser.parse_decimal_es(payload.get("dto_pct"), 20.0)
                if pdf_price <= 0:
                    pdf_price = self.infer_factura_price_from_total(payload, kilos, dto)
                precio = 0.0 if payload.get("_precio_cero_explicito") else self.resolve_factura_price(session, article, factura_fecha, pdf_price)
                iva = OrderDocumentParser.parse_decimal_es(payload.get("iva_pct")) if reviewed else 0.0
                total_linea = (kilos * precio) * (1.0 - (dto / 100.0)) if kilos > 0 and precio > 0 else 0.0

                if reviewed:
                    total_linea = OrderDocumentParser.parse_decimal_es(payload["total_linea"])
                session.add(
                    FacturaItem(
                        pedido_id=str(pedido.pedido_id or "").strip(),
                        factura_id=str(factura_header.factura_id or "").strip(),
                        factura_numero=str(factura_header.factura_numero or "").strip(),
                        factura_fecha=factura_fecha,
                        albaran_numero=albaran_numero,
                        articulo_codigo=articulo_codigo,
                        articulo_id=articulo_id,
                        articulo_descripcion=str(payload.get("articulo_descripcion") or "").strip(),
                        articulo_cantidad=uds,
                        articulo_envase=envase,
                        articulo_kilos=kilos,
                        articulo_lote=str(payload.get("articulo_lote") or "").strip(),
                        articulo_caducidad=self.parse_optional_date(payload.get("articulo_caducidad")),
                        precio_unitario=precio,
                        dto_pct=dto,
                        iva_pct=iva,
                        total_linea=total_linea,
                    )
                )
                session.commit() if _session is None else session.flush()
                imported_rows += 1

            for idx, payload in enumerate(mapped_rows, start=2):
                try:
                    self.validate_required_fields(payload, ["factura_numero", "factura_fecha", "articulo_codigo"])
                    create_row(payload)
                    result.imported += 1
                except Exception as exc:
                    if _session is not None:
                        raise
                    result.errors.append(f"Fila {idx}: {exc}")
            if imported_rows == 0 and factura_header is not None:
                session.delete(factura_header)
                session.commit() if _session is None else session.flush()
        return result

    def enrich_factura_rows_from_tarifa(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not rows:
            return rows
        enriched: list[dict[str, Any]] = []
        with Session(engine) as session:
            for row in rows:
                payload = dict(row)
                factura_fecha = self.parse_date(payload.get("factura_fecha"))
                article = self.find_article_by_code(session, str(payload.get("articulo_codigo") or "").strip())
                uds = OrderDocumentParser.parse_decimal_es(payload.get("articulo_cantidad"), 0.0)
                envase = OrderDocumentParser.parse_decimal_es(payload.get("articulo_envase"), 0.0)
                kilos = OrderDocumentParser.parse_decimal_es(payload.get("articulo_kilos"), 0.0)
                formato_kg = 0.0
                if article is not None:
                    formato_kg = float(getattr(article, "articulo_envase_peso_total", 0.0) or 0.0)
                    if formato_kg > 0 and envase <= 0:
                        envase = formato_kg
                if uds <= 0 and envase > 0 and kilos > 0:
                    uds = kilos / envase
                    payload["articulo_cantidad"] = OrderDocumentParser.format_number_es(uds, 0)
                if kilos <= 0 and uds > 0 and envase > 0:
                    kilos = uds * envase
                dto = OrderDocumentParser.parse_decimal_es(payload.get("dto_pct"), 20.0)
                pdf_price = OrderDocumentParser.parse_decimal_es(payload.get("precio_unitario"), 0.0)
                if pdf_price <= 0:
                    pdf_price = self.infer_factura_price_from_total(payload, kilos, dto)
                tarifa_price = 0.0
                if article is not None:
                    tarifa_price = self.find_tarifa_price(
                        session,
                        str(getattr(article, "articulo_id", "") or "").strip(),
                        factura_fecha.year,
                        formato_kg,
                    )
                precio = 0.0 if payload.get("_precio_cero_explicito") else (pdf_price if pdf_price > 0 else tarifa_price)
                payload["precio_discrepancia"] = tarifa_price > 0 and pdf_price > 0 and abs(tarifa_price - pdf_price) > 0.01
                total_linea = (kilos * precio) * (1.0 - (dto / 100.0)) if kilos > 0 and precio > 0 else 0.0
                if envase > 0:
                    payload["articulo_envase"] = OrderDocumentParser.format_number_es(envase, 2)
                if kilos > 0:
                    payload["articulo_kilos"] = OrderDocumentParser.format_number_es(kilos, 2)
                if precio > 0:
                    payload["precio_unitario"] = OrderDocumentParser.format_number_es(precio, 2)
                payload["dto_pct"] = OrderDocumentParser.format_number_es(dto, 0)
                iva = OrderDocumentParser.parse_decimal_es(payload.get("iva_pct"), 0.0)
                payload["iva_pct"] = OrderDocumentParser.format_number_es(iva, 0)
                if total_linea > 0:
                    payload["total_linea"] = OrderDocumentParser.format_number_es(total_linea, 2)
                enriched.append(payload)
        return enriched

    def repair_albaran_item_mappings(self, session: Session, pedido_id: str, albaran_id: str = "") -> None:
        clean_pedido_id = str(pedido_id or "").strip()
        if not clean_pedido_id:
            return
        pedido = session.get(Pedido, clean_pedido_id)
        if pedido is None:
            return
        query = select(AlbaranItem).where(AlbaranItem.pedido_id == clean_pedido_id)
        clean_albaran_id = str(albaran_id or "").strip()
        if clean_albaran_id:
            query = query.where(AlbaranItem.albaran_id == clean_albaran_id)
        rows = list(session.exec(query))
        touched_albaran_ids: set[str] = set()
        changed = False
        for albaran_item in rows:
            current_articulo_id = str(getattr(albaran_item, "articulo_id", "") or "").strip()
            article = session.exec(select(IngredienteIreks).where(IngredienteIreks.articulo_id == current_articulo_id)).first() if current_articulo_id else None
            if article is None:
                codigo = str(getattr(albaran_item, "articulo_codigo", "") or "").strip()
                article = self.find_article_by_code(session, codigo, pedido_id=pedido_id)
                current_articulo_id = str(getattr(article, "articulo_id", "") or "").strip() if article else ""
                if not current_articulo_id:
                    continue
                albaran_item.articulo_id = current_articulo_id
                session.add(albaran_item)
                changed = True

            touched_albaran_id = str(getattr(albaran_item, "albaran_id", "") or "").strip()
            if touched_albaran_id:
                touched_albaran_ids.add(touched_albaran_id)
        if not changed:
            return
        session.flush()
        for touched_albaran_id in touched_albaran_ids:
            self.rebuild_order_pendientes(session, clean_pedido_id, touched_albaran_id)
        session.commit()

    def refresh_albaran_item_mapping(self, albaran_item_id: str) -> None:
        with Session(engine) as session:
            albaran_item = session.get(AlbaranItem, albaran_item_id)
            if albaran_item is None:
                raise ValueError("Item de albaran no encontrado.")
            codigo = str(getattr(albaran_item, "articulo_codigo", "") or "").strip()
            if not codigo:
                raise ValueError("El item no tiene codigo de articulo para refrescar.")
            article = self.find_article_by_code(session, codigo, pedido_id=albaran_item.pedido_id)
            if article is None:
                raise ValueError(f"El codigo sigue sin existir en productos: {codigo}")
            articulo_id = str(getattr(article, "articulo_id", "") or "").strip()
            if not articulo_id:
                raise ValueError(f"Articulo sin ID para codigo: {codigo}")
            if str(getattr(albaran_item, "articulo_id", "") or "").strip() != articulo_id:
                albaran_item.articulo_id = articulo_id
                session.add(albaran_item)
                session.flush()

            self.rebuild_order_pendientes(
                session,
                str(getattr(albaran_item, "pedido_id", "") or "").strip(),
                str(getattr(albaran_item, "albaran_id", "") or "").strip(),
            )

    def rebuild_order_pendientes(self, session: Session, pedido_id: str, albaran_id: str, *, commit: bool = True) -> None:
        if not pedido_id or not albaran_id:
            return
        from app.models import PedidoRecepcionRevision
        from app.services.order_receipt_assignment_service import sync_receipt_pending
        selected = session.get(Pedido, pedido_id)
        if selected is not None and session.exec(
            select(PedidoRecepcionRevision)
            .join(AlbaranItem, AlbaranItem.item_id == PedidoRecepcionRevision.albaran_item_id)
            .join(Pedido, Pedido.pedido_id == AlbaranItem.pedido_id)
            .where(Pedido.almacen_id == selected.almacen_id)
        ).first() is not None:
            sync_receipt_pending(session, pedido_id)
            session.commit() if commit else session.flush()
            return
        pedido = session.get(Pedido, pedido_id)
        if pedido is None:
            return
        almacen_id = str(getattr(pedido, "almacen_id", "") or "").strip()
        if not almacen_id:
            return

        pedidos_almacen = list(
            session.exec(
                select(Pedido)
                .where(Pedido.almacen_id == almacen_id)
                .order_by(cast(Any, Pedido.pedido_fecha), Pedido.pedido_numero, Pedido.pedido_id)
            )
        )
        pedido_ids = [str(getattr(row, "pedido_id", "") or "").strip() for row in pedidos_almacen]
        pedido_ids = [x for x in pedido_ids if x]
        if not pedido_ids:
            return

        existing = list(session.exec(select(PedidoPendiente).where(cast(Any, PedidoPendiente.pedido_id).in_(pedido_ids))))
        for row in existing:
            session.delete(row)
        session.flush()

        pedido_order = {pid: idx for idx, pid in enumerate(pedido_ids)}
        albaran_rows = list(
            session.exec(
                select(AlbaranItem, Albaran)
                .outerjoin(Albaran, cast(Any, Albaran.albaran_id == AlbaranItem.albaran_id))
                .where(cast(Any, AlbaranItem.pedido_id).in_(pedido_ids))
                .order_by(cast(Any, Albaran.albaran_fecha), Albaran.albaran_numero, AlbaranItem.item_id)
            )
        )
        orders_with_receipts = {
            str(getattr(albaran_item, "pedido_id", "") or "").strip()
            for albaran_item, _albaran in albaran_rows
            if str(getattr(albaran_item, "pedido_id", "") or "").strip()
        }
        if not orders_with_receipts:
            session.commit() if commit else session.flush()
            return

        cutoff_index = max((pedido_order.get(pedido_ref_id, -1) for pedido_ref_id in orders_with_receipts), default=-1)
        if cutoff_index < 0:
            session.commit() if commit else session.flush()
            return
        cutoff_ids = {pid for pid, idx in pedido_order.items() if idx <= cutoff_index}

        ordered_rows = list(
            session.exec(select(PedidoItem).where(cast(Any, PedidoItem.pedido_id).in_(list(cutoff_ids))))
        )
        ordered_by_article_pedido: dict[str, dict[str, float]] = {}
        for row in ordered_rows:
            row_pedido_id = str(getattr(row, "pedido_id", "") or "").strip()
            articulo_id = str(getattr(row, "articulo_id", "") or "").strip()
            if not row_pedido_id or not articulo_id:
                continue
            by_pedido = ordered_by_article_pedido.setdefault(articulo_id, {})
            by_pedido[row_pedido_id] = by_pedido.get(row_pedido_id, 0.0) + float(getattr(row, "articulo_cantidad", 0.0) or 0.0)

        stats: dict[tuple[str, str], dict[str, float]] = {}
        open_by_article: dict[str, list[dict[str, float | str]]] = {}
        for articulo_id, by_pedido in ordered_by_article_pedido.items():
            for row_pedido_id in sorted(by_pedido.keys(), key=lambda pid: pedido_order.get(pid, 10**9)):
                ordered_qty = float(by_pedido.get(row_pedido_id, 0.0) or 0.0)
                if ordered_qty <= 1e-9:
                    continue
                stats[(row_pedido_id, articulo_id)] = {"ordered": ordered_qty, "received": 0.0}
                open_by_article.setdefault(articulo_id, []).append({"pedido_id": row_pedido_id, "remaining": ordered_qty})

        excess_by_pedido_article: dict[tuple[str, str], float] = {}
        for albaran_item, _albaran in albaran_rows:
            source_pedido_id = str(getattr(albaran_item, "pedido_id", "") or "").strip()
            if source_pedido_id not in cutoff_ids:
                continue
            articulo_id = str(getattr(albaran_item, "articulo_id", "") or "").strip()
            cantidad = float(getattr(albaran_item, "articulo_cantidad", 0.0) or 0.0)
            if not source_pedido_id or not articulo_id or cantidad <= 1e-9:
                continue
            pending_queue = open_by_article.get(articulo_id, [])
            remaining = cantidad
            while remaining > 1e-9 and pending_queue:
                target = pending_queue[0]
                target_pedido_id = str(target.get("pedido_id") or "").strip()
                target_remaining = float(target.get("remaining", 0.0) or 0.0)
                if target_remaining <= 1e-9:
                    pending_queue.pop(0)
                    continue
                applied = min(target_remaining, remaining)
                stats[(target_pedido_id, articulo_id)]["received"] += applied
                target["remaining"] = target_remaining - applied
                remaining -= applied
                if float(target["remaining"] or 0.0) <= 1e-9:
                    pending_queue.pop(0)
            if remaining > 1e-9:
                key = (source_pedido_id, articulo_id)
                excess_by_pedido_article[key] = excess_by_pedido_article.get(key, 0.0) + remaining

        for (row_pedido_id, articulo_id), values in stats.items():
            cantidad_pedida = float(values["ordered"] or 0.0)
            cantidad_recibida = float(values["received"] or 0.0)
            cantidad_pendiente = cantidad_pedida - cantidad_recibida
            if cantidad_pendiente <= 1e-9:
                continue
            session.add(
                PedidoPendiente(
                    pedido_id=row_pedido_id,
                    albaran_id=albaran_id,
                    articulo_id=articulo_id,
                    cantidad_pedida=cantidad_pedida,
                    cantidad_recibida=cantidad_recibida,
                    cantidad_pendiente=cantidad_pendiente,
                    estado="pendiente",
                )
            )

        for (source_pedido_id, articulo_id), exceso_qty in excess_by_pedido_article.items():
            if exceso_qty <= 1e-9:
                continue
            session.add(
                PedidoPendiente(
                    pedido_id=source_pedido_id,
                    albaran_id=albaran_id,
                    articulo_id=articulo_id,
                    cantidad_pedida=0.0,
                    cantidad_recibida=exceso_qty,
                    cantidad_pendiente=-exceso_qty,
                    estado="exceso",
                )
            )
        session.commit() if commit else session.flush()

    def find_article_by_code(self, session: Session, codigo: str, *,
                             pedido_id: str = "") -> IngredienteIreks | None:
        candidates = OrderDocumentParser.article_code_candidates(codigo)
        if not candidates:
            return None
        matches = list(session.exec(
            select(IngredienteIreks).where(
                cast(Any, IngredienteIreks.articulo_referencia).in_(candidates)
                | cast(Any, IngredienteIreks.articulo_referencia_corta).in_(candidates)
            )
        ))
        if not matches:
            return None
        if pedido_id:
            ordered_ids = set(session.exec(select(PedidoItem.articulo_id).where(
                PedidoItem.pedido_id == pedido_id)))
            ordered = [row for row in matches if row.articulo_id in ordered_ids]
            if len(ordered) == 1:
                return ordered[0]
            if ordered:
                raise ValueError(f"El codigo {codigo} corresponde a varios productos del pedido. Revisa sus fichas.")
        active = [row for row in matches if row.articulo_status_activo]
        eligible = active or matches
        if len(eligible) == 1:
            return eligible[0]
        raise ValueError(f"El codigo {codigo} corresponde a varios productos. Revisa sus fichas antes de importar.")

    def resolve_factura_price(
        self,
        session: Session,
        article: IngredienteIreks | None,
        factura_fecha: date,
        pdf_price: float,
    ) -> float:
        fallback_price = float(pdf_price or 0.0)
        if fallback_price > 0:
            return fallback_price
        if article is None:
            return 0.0
        articulo_id = str(getattr(article, "articulo_id", "") or "").strip()
        if not articulo_id:
            return 0.0
        tarifa_ano = int(getattr(factura_fecha, "year", date.today().year) or date.today().year)
        formato_kg = float(getattr(article, "articulo_envase_peso_total", 0.0) or 0.0)
        tarifa_price = self.find_tarifa_price(session, articulo_id, tarifa_ano, formato_kg)
        if tarifa_price > 0:
            return tarifa_price
        return fallback_price

    def find_tarifa_price(self, session: Session, articulo_id: str, tarifa_ano: int, formato_kg: float) -> float:
        return self.tarifa_with_year(session, articulo_id, tarifa_ano, formato_kg)[0]

    def tarifa_with_year(self, session, articulo_id, tarifa_ano, formato_kg):
        clean_articulo_id = str(articulo_id or "").strip()
        if not clean_articulo_id:
            return 0.0, None
        tarifa = session.exec(
            select(TarifaPrecioIreks)
            .where(TarifaPrecioIreks.articulo_id == clean_articulo_id, TarifaPrecioIreks.tarifa_ano == tarifa_ano)
            .order_by(cast(Any, TarifaPrecioIreks.id).desc())
        ).first()
        if tarifa is None:
            tarifa = session.exec(
                select(TarifaPrecioIreks)
                .where(TarifaPrecioIreks.articulo_id == clean_articulo_id, TarifaPrecioIreks.tarifa_ano <= tarifa_ano)
                .order_by(cast(Any, TarifaPrecioIreks.tarifa_ano).desc(), cast(Any, TarifaPrecioIreks.id).desc())
            ).first()
        if tarifa is None:
            tarifa = session.exec(
                select(TarifaPrecioIreks)
                .where(TarifaPrecioIreks.articulo_id == clean_articulo_id)
                .order_by(cast(Any, TarifaPrecioIreks.tarifa_ano).desc(), cast(Any, TarifaPrecioIreks.id).desc())
            ).first()
        if tarifa is not None:
            precio = float(getattr(tarifa, "precio_fabricante", 0.0) or 0.0)
            if precio <= 0:
                precio = float(getattr(tarifa, "precio_distribuidor", 0.0) or 0.0)
            if precio > 0:
                return (precio / formato_kg if formato_kg > 0 else precio), tarifa.tarifa_ano
        return 0.0, None

    def infer_factura_price_from_total(self, payload: dict[str, Any], kilos: float, dto: float) -> float:
        total_pdf = OrderDocumentParser.parse_decimal_es(payload.get("total_linea"), 0.0)
        factor = 1.0 - (float(dto or 0.0) / 100.0)
        if total_pdf <= 0 or kilos <= 0 or factor <= 0:
            return 0.0
        return total_pdf / (kilos * factor)

    @staticmethod
    def validate_required_fields(payload: dict[str, Any], required: list[str]) -> None:
        for field_name in required:
            if not str(payload.get(field_name) or "").strip():
                raise ValueError(f"Campo obligatorio vacio: {field_name}")

    @staticmethod
    def parse_float(value: object, default: float = 0.0) -> float:
        return OrderDocumentParser.parse_decimal_es(value, default)

    def _delete_albaran_item_movements(self, session: Session, item: AlbaranItem) -> None:
        from app.models import PedidoFaltante
        if session.exec(select(PedidoFaltante).where(PedidoFaltante.reposicion_item_id == item.item_id)).first():
            raise ValueError("La recepción está vinculada a la reposición de un faltante y debe conservarse.")
        item_id = str(getattr(item, "item_id", "") or "").strip()
        seen_ids: set[int] = set()
        if item_id:
            movements = list(session.exec(select(AlmacenMovimiento).where(AlmacenMovimiento.albaran_item_id == item_id)))
            if any(m.pedido_albaran_numero.startswith(REVERSAL_PREFIX) for m in movements):
                raise ValueError("La línea tiene una reversión auditada y debe conservarse.")
            for mov in movements:
                mov_id = int(getattr(mov, "id", 0) or 0)
                if mov_id > 0:
                    seen_ids.add(mov_id)
                session.delete(mov)

        albaran_numero = str(getattr(item, "albaran_numero", "") or "").strip()
        articulo_id = str(getattr(item, "articulo_id", "") or "").strip()
        if not albaran_numero or not articulo_id:
            return
        candidates = list(
            session.exec(
                select(AlmacenMovimiento).where(
                    AlmacenMovimiento.pedido_albaran_numero == albaran_numero,
                    AlmacenMovimiento.articulo_id == articulo_id,
                )
            )
        )
        cantidad = float(getattr(item, "articulo_cantidad", 0.0) or 0.0)
        lote = str(getattr(item, "articulo_lote", "") or "").strip()
        caducidad = getattr(item, "articulo_caducidad", None)
        for mov in candidates:
            mov_id = int(getattr(mov, "id", 0) or 0)
            if mov_id > 0 and mov_id in seen_ids:
                continue
            if str(getattr(mov, "albaran_item_id", "") or "").strip():
                continue
            if abs(float(getattr(mov, "cantidad", 0.0) or 0.0) - cantidad) > 1e-9:
                continue
            if str(getattr(mov, "articulo_lote", "") or "").strip() != lote:
                continue
            if getattr(mov, "articulo_caducidad", None) != caducidad:
                continue
            session.delete(mov)

    def _delete_legacy_albaran_movements(self, session: Session, pedido: Pedido, albaran: Albaran) -> None:
        almacen_id = str(getattr(pedido, "almacen_id", "") or "").strip()
        albaran_numero = str(getattr(albaran, "albaran_numero", "") or "").strip()
        if not almacen_id or not albaran_numero:
            return
        movements = list(
            session.exec(
                select(AlmacenMovimiento).where(
                    AlmacenMovimiento.almacen_id == almacen_id,
                    AlmacenMovimiento.pedido_albaran_numero == albaran_numero,
                )
            )
        )
        for mov in movements:
            if str(getattr(mov, "albaran_item_id", "") or "").strip():
                continue
            session.delete(mov)

    def _sync_pedido_albaran_numero_after_delete(self, session: Session, pedido: Pedido, deleted_albaran_numero: str) -> None:
        current = str(getattr(pedido, "pedido_albaran_numero", "") or "").strip()
        if current != str(deleted_albaran_numero or "").strip():
            return
        pedido_id = str(getattr(pedido, "pedido_id", "") or "").strip()
        remaining = session.exec(
            select(Albaran)
            .where(Albaran.pedido_id == pedido_id)
            .order_by(Albaran.albaran_fecha.desc(), Albaran.albaran_numero.desc())
        ).first()
        pedido.pedido_albaran_numero = str(getattr(remaining, "albaran_numero", "") or "").strip() if remaining else ""
        session.add(pedido)

    @staticmethod
    def try_parse_date(value: object) -> date | None:
        if isinstance(value, datetime):
            return value.date()
        if isinstance(value, date):
            return value

        if value is not None:
            as_text = str(value).strip()
            if re.fullmatch(r"\d+([.,]\d+)?", as_text):
                try:
                    serial = float(as_text.replace(",", "."))
                    if serial > 0:
                        return datetime.fromordinal(date(1899, 12, 30).toordinal() + int(serial)).date()
                except Exception:
                    pass

            to_py = getattr(value, "to_pydatetime", None)
            if callable(to_py):
                try:
                    dt = to_py()
                    if isinstance(dt, datetime):
                        return dt.date()
                except Exception:
                    pass

        text_value = str(value or "").strip()
        for fmt in (
            "%Y-%m-%d",
            "%d/%m/%Y",
            "%d-%m-%Y",
            "%Y/%m/%d",
            "%d.%m.%Y",
            "%d/%m/%y",
            "%d-%m-%y",
            "%Y-%m-%d %H:%M:%S",
            "%Y-%m-%dT%H:%M:%S",
            "%Y-%m-%dT%H:%M:%S.%f",
        ):
            try:
                return datetime.strptime(text_value, fmt).date()
            except Exception:
                continue
        return None

    def parse_date(self, value: object) -> date:
        parsed = self.try_parse_date(value)
        if parsed is not None:
            return parsed
        return date.today()

    def parse_optional_date(self, value: object) -> date | None:
        text = str(value or "").strip()
        if not text:
            return None
        return self.try_parse_date(value)

    def parse_required_date(self, value: object, field_name: str) -> date:
        parsed = self.try_parse_date(value)
        if parsed is None:
            raise ValueError(f"Formato de fecha invalido en {field_name}: {value}")
        return parsed

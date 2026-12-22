"""Adapt the existing product services to the desktop product workspace."""
import os
import webbrowser
from datetime import date
from uuid import uuid4

from sqlmodel import Session, select
from app.core.database import engine
from app.models import Albaran, Pedido, PedidoItem

from app.services.ingredient_ireks_service import IngredientIreksService
from app.services.monthly_orders_service import MonthlyOrdersService
from app.services.order_query_service import OrderQueryService
from app.services.warehouse_inventory_service import compute_current_stock_rows
from app.services.sales_annual_comparison_service import SalesAnnualComparisonService
from app.services.warehouse_catalog_service import WarehouseCatalogService
from app.services.document_library_service import DocumentLibraryService
from app.services.document_product_link_service import TECHNICAL_SHEET_AREA
from app.services.whatsapp_share_service import WhatsAppShareService
from app.services.technical_sheet_mail_service import TechnicalSheetMailService
from app.services.product_report_flow_service import ProductReportFlowService
from app.services.report_export_service import ReportExportService
from app.services.ingredient_products_import_flow_service import IngredientProductsImportFlowService


def activity(product, section, year, warehouse):
    service = IngredientIreksService()
    aid = product.articulo_id
    if section == "customers":
        sales = SalesAnnualComparisonService()
        years = sales.list_years_clientes()
        current = year or max(years, default=date.today().year)
        rows = sales.listar_clientes_consumidores_producto(
            current, aid, product.articulo_referencia_corta or product.articulo_referencia,
            product.articulo_descripcion)
        return dict(years=years, year=current, rows=[
            [r.cliente_nombre, r.cliente_isla, r.ultimo_periodo, r.kg_curr, r.unidades_curr, r.euros_curr]
            for r in rows if r.kg_curr > 0 or r.euros_curr > 0])
    if section == "orders":
        orders = {o.pedido_id: o for o in OrderQueryService().list_raw_orders()}
        options = OrderQueryService().warehouse_filter_options()
        rows = []
        for r in service.pedido_items(aid):
            o = orders.get(r.pedido_id)
            if warehouse and (not o or o.almacen_id != warehouse):
                continue
            rows.append([r.pedido_item_fecha, r.pedido_numero, r.pedido_albaran_numero,
                         r.articulo_cantidad, getattr(r, "articulo_lote", ""), getattr(r, "articulo_caducidad", None)])
        current = year or date.today().year
        months = MonthlyOrdersService().product_monthly_rows_for(
            articulo_id=aid, almacen_id=warehouse, date_from=date(current-1, 1, 1),
            date_to=date(current, 12, 31))
        return dict(rows=rows, options=options, months=[[m.year, m.month, m.quantity] for m in months])
    moves, items = service.movement_payload(aid)
    names, inventories = service.stock_context()
    ids = {m.almacen_id or "" for m in moves} | {x.almacen_id for x in items if x.almacen_id}
    options = []
    for key in sorted(ids, key=lambda k: names.get(k) or ""):
        lots = compute_current_stock_rows([m for m in moves if (m.almacen_id or "") == key])
        options.append(dict(value=key, label=names.get(key) or "Sin almacén asignado",
                            inventory=inventories.get(key),
                            lots=[[r["lote"], r["cantidad"], r["caducidad"]] for r in lots]))
    return dict(options=options, rows=[
        [m.fecha_pedido, m.pedido_numero, m.pedido_albaran_numero, m.cantidad,
         m.articulo_lote, m.articulo_caducidad, m.almacen_id or ""] for m in moves])


def change_catalog(kind, name, code, parent, identity="", previous=""):
    catalog = WarehouseCatalogService()
    prefix = "articulo_" + kind if kind in ("familia", "subfamilia") else kind
    if not name.strip():
        raise ValueError("Indica un nombre.")
    payload = {prefix + "_nombre": name.strip(), prefix + "_codigo": code.strip()}
    if kind in ("familia", "subfamilia"):
        if not parent:
            raise ValueError("Falta el fabricante o la familia.")
        payload["fabricante_id" if kind == "familia" else "articulo_familia_id"] = parent
    if identity:
        if kind == "subfamilia":
            return catalog.update_subfamilia(identity, payload, familia_id=previous or parent)
        return getattr(catalog, "update_" + kind)(identity, payload)
    payload[prefix + "_id"] = str(uuid4())
    getattr(catalog, "create_" + kind)(payload)


def remove_catalog(kind, identity, parent):
    service = WarehouseCatalogService()
    if kind == "envase":
        return service.delete_envase(identity)
    return service.delete_classification(kind, identity, familia_id=parent or None)


def import_catalog(kind, path):
    if kind == "productos":
        return IngredientProductsImportFlowService().import_products(path)
    count, errors = getattr(WarehouseCatalogService(), "import_" + kind)(str(path))
    return dict(imported=count, errors=errors)


def sheets():
    return [dict(id=d.document_id, name=d.relative_path)
            for d in DocumentLibraryService().list_documents(area=TECHNICAL_SHEET_AREA)]


def use_documents(command, ids, recipients, subject, body, signature, phone):
    library = DocumentLibraryService()
    allowed = {d["id"] for d in sheets()}
    if not ids or not set(ids).issubset(allowed):
        raise ValueError("Selecciona una ficha técnica de la biblioteca.")
    if command == "mail":
        TechnicalSheetMailService(library).open_draft(document_ids=ids, recipients=recipients,
            subject=subject, body=body, include_signature=signature)
        return
    path = library.resolve_document(ids[0])
    if path.suffix.lower() != ".pdf":
        raise ValueError("Solo se pueden abrir fichas PDF.")
    if command == "open":
        os.startfile(str(path))
    else:
        share = WhatsAppShareService()
        if command == "chat":
            url = share.build_chat_url(phone, body)
            if not webbrowser.open(url):
                raise ValueError("No se pudo abrir WhatsApp.")
        share.reveal_file(path)


def listing(prompt, ids, action, preview=None):
    result = ProductReportFlowService().generate_report(prompt, selected_product_ids=ids)
    r = result.report
    if r is None:
        raise ValueError(result.message or "No se pudo generar el listado.")
    if action == "preview":
        return dict(title=r.title, headers=r.headers, rows=r.rows)
    import json
    if preview != json.loads(json.dumps(dict(title=r.title, headers=r.headers, rows=r.rows), default=str)):
        raise ValueError("El listado ha cambiado. Vuelve a revisar la vista previa.")
    service = ReportExportService()
    path = service.default_path(r.title, "xlsx" if action == "xlsx" else "pdf", "listados_productos_ireks")
    if action == "xlsx":
        service.export_excel(path, r.title, r.headers, r.rows, "Productos")
    else:
        service.export_pdf(path, r.title, r.headers, r.rows)
    os.startfile(str(path), "print" if action == "print" else "open")
    return dict(path=str(path))


def product_order_history(article_id: str):
    # Aggregate order lines before fetching delivery notes: a split shipment
    # must never multiply the original quantity.
    options = OrderQueryService().warehouse_filter_options()
    labels = {o.value: o.label for o in options}
    rows = {}
    notes = {}
    query = (select(Pedido, PedidoItem)
             .join(PedidoItem, PedidoItem.pedido_id == Pedido.pedido_id)
             .where(PedidoItem.articulo_id == article_id)
             .order_by(Pedido.pedido_fecha.desc(), Pedido.pedido_numero.desc()))
    with Session(engine) as session:
        for order, item in session.exec(query):
            key = order.pedido_id
            wh = order.almacen_id
            labels.setdefault(wh, "Sin asignar")
            cadelsa = "cadelsa" in labels[wh].lower() or order.pedido_ref.upper().startswith("CADELSA-")
            row = rows.setdefault(key, dict(
                day=order.pedido_fecha, warehouse=wh, units=0.0,
                number="" if cadelsa else order.pedido_numero or item.pedido_numero,
                notes=order.pedido_albaran_numero or item.pedido_albaran_numero))
            row["units"] += item.articulo_cantidad
        if rows:
            matching = select(PedidoItem.pedido_id).where(PedidoItem.articulo_id == article_id)
            for note in session.exec(select(Albaran).where(Albaran.pedido_id.in_(matching))):
                if note.albaran_numero.strip():
                    notes.setdefault(note.pedido_id, set()).add(note.albaran_numero.strip())
    for key, numbers in notes.items():
        if key in rows:
            rows[key]["notes"] = ", ".join(sorted(numbers))
    return dict(orders=list(rows.values()),
                options=[dict(value=k, label=v) for k, v in labels.items()])

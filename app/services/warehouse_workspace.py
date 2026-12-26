"""Adaptación de los flujos de escritorio a la ventana de Almacén."""
from datetime import date
from math import isfinite

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.warehouse_catalog_service import WarehouseCatalogService
from app.services.warehouse_count_template_flow_service import WarehouseCountTemplateFlowService
from app.services.warehouse_history_flow_service import WarehouseHistoryFlowService
from app.services.warehouse_inventory_adjustment_flow_service import WarehouseInventoryAdjustmentFlowService
from app.services.warehouse_inventory_service import compute_current_stock_rows
from app.services.warehouse_manual_move_flow_service import WarehouseManualMoveFlowService
from app.services.warehouse_movement_service import WarehouseMovementService
from app.services.api_settings_service import ApiSettingsService


def warehouses():
    return [{"id": c.cliente_id, "name": c.cliente_nombre_comercial or c.cliente_nombre_fiscal}
            for c in WarehouseCatalogService().list_warehouse_clients()
            if (c.cliente_tipo or "").strip().lower() in {"directo", "cliente directo", "cliente_directo", "distribuidor"}
            and (c.cliente_nombre_comercial or c.cliente_nombre_fiscal)]


def check_scope(scope):
    if not scope or scope not in {w["id"] for w in warehouses()}:
        raise ValueError("Selecciona un almacén válido.")


def reversed_ids(moves):
    return {m.pedido_albaran_numero.split("REF:")[-1] for m in moves
            if (m.pedido_albaran_numero or "").startswith("MANUAL-REV|REF:")}


def manual(m, reversed_set):
    return str(m.id) not in reversed_set and (m.pedido_albaran_numero or "").startswith(("MANUAL-IN|", "MANUAL-OUT|"))


def workspace(scope):
    service = WarehouseMovementService()
    moves, items, makers, families, subs = service.movement_payload(almacen_id=scope)
    makers, families, subs = dict(makers), dict(families), dict(subs)
    products = {x.articulo_id: dict(ref=x.articulo_referencia_corta or x.articulo_referencia or "",
                name=x.articulo_descripcion or "", weight=x.articulo_envase_peso_total or 0,
                maker=makers.get(x.fabricante_id, ""), family=families.get(x.articulo_familia_id, ""),
                sub=subs.get(x.articulo_subfamilia_id, "")) for x in items}
    options = service.article_options(scope)
    rev = reversed_ids(moves)
    entries, latest = [], {}
    for m in moves:
        entry = dict(id=m.id, warehouse_id=m.almacen_id, article=m.articulo_id, lot=(m.articulo_lote or "").strip(),
                     expiry=m.articulo_caducidad, day=m.fecha_pedido, units=m.cantidad,
                     order=m.pedido_numero, doc=m.pedido_albaran_numero or "",
                     manual=manual(m, rev), reversed=str(m.id) in rev)
        entries.append(entry)
        latest.setdefault((m.articulo_id, entry["lot"], m.articulo_caducidad), entry)
    stock = []
    for r in compute_current_stock_rows(moves):
        key = r["articulo_id"], r["lote"], r["caducidad"]
        stock.append({**latest[key], "units": r["cantidad"]})
    # El lector legacy sustituye un umbral explícito de cero por uno.
    settings = ApiSettingsService().load_raw().get("warehouse") or {}
    threshold = settings.get("low_stock_threshold_units")
    return dict(stock=stock, moves=entries, products=products, options=options, today=date.today(),
                minimum=float(threshold if threshold is not None else 1))


def movement(scope, body=None, identity=None):
    check_scope(scope)
    service = WarehouseMovementService()
    existing = None
    if identity is not None:
        moves = service.movement_payload(almacen_id=scope)[0]
        existing = next((m for m in moves if m.id == identity), None)
        if not existing or not manual(existing, reversed_ids(moves)):
            raise ValueError("El movimiento no es manual o ya está anulado.")
        if body and body.mode == "out":
            same_lot = (existing.articulo_id, (existing.articulo_lote or "").strip(), existing.articulo_caducidad) == (
                body.articulo_id, body.articulo_lote.strip(), body.articulo_caducidad)
            if not same_lot:
                # El servicio descuenta la salida previa incluso al cambiar de lote.
                available = service.current_stock_for(
                    almacen_id=service.manual_move_warehouse_id(scope), articulo_id=body.articulo_id,
                    lote=body.articulo_lote.strip(), caducidad=body.articulo_caducidad)
                if body.cantidad > available + .0001:
                    raise ValueError("El nuevo lote no tiene suficiente stock.")
        if body is None:
            service.reverse_manual_move(existing)
            return True
        if (existing.cantidad > 0) != (body.mode == "in"):
            raise ValueError("No se puede cambiar el sentido del movimiento.")
    if body.articulo_id not in {v[0] for v in service.article_options(scope)}:
        raise ValueError("El artículo no pertenece al almacén.")
    flow = WarehouseManualMoveFlowService(movement_service=service)
    context = flow.build_manual_move_context(body.model_dump(mode="json"), mode=body.mode,
                                             almacen_id=scope, existing=existing)
    if context.status != "ready":
        raise ValueError(context.message)
    result = flow.submit_manual_move(context)
    if result.status != "success":
        raise ValueError(result.message)
    return True


def counts(scope, rows, counter="", approver="", apply=False):
    check_scope(scope)
    current = workspace(scope)
    stock = {(s["article"], s["lot"], s["expiry"]): s["units"] for s in current["stock"]}
    seen, inputs = set(), []
    for line in rows:
        key = line.article, line.lot, line.expiry
        if key in seen or key not in stock or abs(stock[key]-line.expected) > .00001:
            raise ValueError("El lote se ha repetido o el stock ha cambiado. Actualiza antes de aplicar.")
        seen.add(key)
        inputs.append(dict(articulo_id=line.article, articulo_lote=line.lot,
                           articulo_caducidad_iso=str(line.expiry or ""), conteo_text=str(line.count),
                           teorico_text=str(stock[key]), peso=current["products"][line.article]["weight"]))
    flow = WarehouseInventoryAdjustmentFlowService()
    prepared = flow.prepare_adjustments(inputs, almacen_id=scope)
    if not prepared.pending:
        raise ValueError(prepared.message or "Sin diferencias.")
    if apply:
        result = flow.apply_adjustments(prepared, almacen_id=scope, contador=counter, aprobador=approver)
        if result.status != "success":
            raise ValueError(result.message)
        return result.message
    return [{k: v for k, v in item.items() if k != "mov"} for item in prepared.pending]


def import_counts(path):
    book = load_workbook(path, read_only=True, data_only=True)
    try:
        rows = iter(book.active.values)
        columns = [str(v).strip().lower() for v in next(rows, ())]
        idx = WarehouseCountTemplateFlowService.count_template_column_indexes(columns)
        if min(idx) < 0:
            raise ValueError("Faltan articulo_id, lote o conteo_uds.")
        result = []
        for i, row in enumerate(rows, 2):
            article, lot, value = (row[j] for j in idx)
            if value is None or not str(value).strip():
                continue
            count = float(str(value).replace(",", "."))
            if not article or count < 0 or not isfinite(count):
                raise ValueError(f"Conteo incorrecto en la fila {i}.")
            expiry = row[columns.index("caducidad")] if "caducidad" in columns else None
            result.append(dict(article=str(article).strip(), lot=str(lot or "").strip(),
                               expiry=str(expiry or "")[:10], count=count))
        if not result:
            raise ValueError("No hay conteos en la plantilla.")
        return result
    finally:
        book.close()


def workbook(scope, selected="", history=False):
    book = Workbook()
    sheet = book.active
    if selected or history:
        payload = WarehouseHistoryFlowService().prepare_export_payload(scope, selected)
        if not payload.headers:
            raise ValueError("No hay inventarios para esta selección.")
        sheet.title = "Inventarios"
        sheet.append(["inventario_id", "fecha", "almacen_id", "contador", "aprobador", "lineas", "ajustes", "estado"])
        for h in payload.headers:
            sheet.append([h.inventario_id, h.fecha.isoformat() if h.fecha else "", h.almacen_id,
                          h.contador, h.aprobador, int(h.lineas or 0), int(h.ajustes or 0), h.estado])
        sheet = book.create_sheet("Detalle")
        sheet.append(["inventario_id", "articulo_id", "ref", "nombre", "lote", "caducidad",
                      "teorico_uds", "conteo_uds", "diferencia_uds", "kg_ajuste"])
        items = {x.articulo_id: x for x in payload.items}
        for line in payload.details:
            item = items.get(line.articulo_id)
            sheet.append([line.inventario_id, line.articulo_id,
                          getattr(item, "articulo_referencia_corta", "") or line.articulo_id,
                          getattr(item, "articulo_descripcion", "") or line.articulo_id,
                          line.articulo_lote, line.articulo_caducidad.isoformat() if line.articulo_caducidad else "",
                          float(line.teorico_uds or 0), float(line.conteo_uds or 0),
                          float(line.diferencia_uds or 0), float(line.kg_ajuste or 0)])
            for cell in sheet[sheet.max_row][6:]:
                cell.number_format = "#,##0.00"
    else:
        check_scope(scope)
        data = workspace(scope)
        sheet.title = "Conteo"
        sheet.append(["articulo_id", "ref", "nombre", "lote", "caducidad", "teorico_uds", "conteo_uds"])
        for row in data["stock"]:
            p = data["products"].get(row["article"], {})
            sheet.append([row["article"], p.get("ref"), p.get("name"), row["lot"], str(row["expiry"] or ""), row["units"], None])
    for ws in book:
        ws.freeze_panes = "A2"
        for j, col in enumerate(ws.columns, 1):
            col[0].font = Font(bold=True)
            col[0].fill = PatternFill("solid", fgColor="E5F1FF")
            ws.column_dimensions[get_column_letter(j)].width = max(14, min(54, max(len(str(c.value)) for c in col)+2))
            for cell in col:
                if cell.data_type == "f":
                    cell.data_type = "s"
    return book

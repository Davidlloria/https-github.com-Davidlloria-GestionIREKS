"""Operaciones de Ventas compartidas con los servicios de escritorio."""
import json
import logging
from contextlib import contextmanager
from app.services.sales_reconciliation_service import SalesOpResult
from datetime import datetime
from sqlalchemy import inspect, text
from app.core.database import engine
from app.services.sales_tools_service import SalesToolsService
from app.services.igsa_sale_details_service import IgsaSaleDetailsService
from app.services.sales_ai_assistant_service import SalesQueryAssistantService


def monthly(service, source, year, client, filters):
    # Un solo desglose para todos los artículos, reutilizable al cambiar de fila.
    points = []
    for month in range(1, 13):
        if source == "clientes":
            rows = service.listar_resumen_anual_clientes(
                year=year, cliente_id=client, month_from=month, month_to=month, **filters)
        elif source == "igsa":
            rows = service.listar_resumen_anual_igsa(year=year, month=month, **filters)
        else:
            rows = service.listar_resumen_anual(year=year, month=month, cliente_id=client, **filters)
        for r in rows:
            values = ([r.kg_prev, r.kg_curr, r.euros_prev, r.euros_curr] if source == "clientes"
                      else [r.kilos_prev, r.kilos_curr, r.ventas_prev, r.ventas_curr])
            points.append(dict(month=month, article=r.articulo_id, code=r.codigo, name=r.nombre, values=values))
    return points


def igsa(service, view, year, month, accumulated, article, code, filters):
    detail = IgsaSaleDetailsService(service._engine)
    if view == "history":
        return detail.history()[::-1]
    if view == "products":
        return [dict(id=p.articulo_id, label=f"{p.articulo_referencia_corta or p.articulo_referencia} · {p.articulo_descripcion}")
                for p in detail.products()]
    if view == "compare":
        party = detail.igsa_party_id()
        if not party:
            raise ValueError("No se ha identificado al cliente IGSA de IREKS.")
        return detail.compare(year, month, accumulated, cliente_id=party, **filters)
    return [r for r in detail.list_lines(year, month, accumulated)
            if (r["articulo_id"] == article if article else code and r["codigo"] == code)]


def analysis(service, question, defaults):
    result = SalesQueryAssistantService(sales_service=service).answer(question, defaults)
    if not result.ok:
        raise ValueError(result.message)
    return result.text


def record(action, detail, result):
    SalesToolsService().record_history(
        created_at=datetime.now().isoformat(timespec="seconds"), action=action,
        detail=detail, status="OK" if result.ok else "ERROR", message=result.message,
        warnings_json=json.dumps(getattr(result, "warnings", []), ensure_ascii=False))
    return result


@contextmanager
def audit_failure(action, detail, enabled=True):
    try:
        yield
    except Exception as exc:
        if enabled:
            try:
                reason = getattr(exc, "detail", None) or str(exc) or type(exc).__name__
                record(action, detail, SalesOpResult(False, str(reason)))
            except Exception:
                logging.exception("Error al registrar el fallo de Ventas")
        raise


def history(action="all"):
    # El método de escritorio crea la tabla al leerla. Evitar DDL en GET.
    if not inspect(engine).has_table("sales_tools_history"):
        return []
    with engine.connect() as conn:
        return [dict(r) for r in conn.execute(text(
            "SELECT created_at,action,detail,status,message,warnings_json FROM sales_tools_history "
            "WHERE :action = 'all' OR action = :action ORDER BY id DESC LIMIT 200"
        ), {"action": action}).mappings()]


def transfer(service, path, source, commit, replace):
    if replace and source != "clientes":
        raise ValueError("Solo se admite corrección de lotes de clientes.")
    if source == "ireks":
        if not commit:
            rows, *_ = service._normalize_ireks_json_payload(service._read_json(path))
            if not rows:
                raise ValueError("El JSON no contiene ventas.")
            return dict(total=len(rows), rows=rows[:300], issues=[], valid=len(rows))
        result = service.import_ireks_json(path)
    elif source == "igsa":
        if not commit:
            preview = service.preview_igsa_excel(path)
        else:
            result = service.import_igsa_excel(path)
    else:
        preview = service.preview_clientes_excel(path)
        if commit:
            result = service.import_clientes_excel(path, replace_existing=replace, preview=preview)
    if not commit:
        return dict(total=preview.total_rows, valid=preview.valid_rows, rows=preview.preview_rows,
                    issues=preview.issues, duplicates=getattr(preview, "duplicate_rows", 0))
    return record("import", f"{source} · {path.name}", result)


def export(action, title, headers, rows):
    import os
    from uuid import uuid4
    from app.services.report_export_service import ReportExportService

    service = ReportExportService()
    suffix = "xlsx" if action == "excel" else "pdf"
    path = service.default_path("Ventas_" + uuid4().hex[:10], suffix, folder="sales")
    if action == "excel":
        def safe(value):
            return "'" + value if isinstance(value, str) and value.startswith("=") else value
        service.export_excel(path, title, [safe(h) for h in headers],
                             [[safe(x) for x in row] for row in rows], "Ventas", column_formats=tuple("#,##0.00" for _ in headers))
    else:
        service.export_pdf(path, title, headers, rows)
    os.startfile(str(path), "print" if action == "print" else "open")
    record("export", title, SalesOpResult(True, str(path)))
    return {"path": str(path)}


def sales_buckets(service, source, year, month, accumulated, client, filters, groups):
    from collections import defaultdict

    levels = [k for k in ("Mes", "Cliente", "Fabricante", "Familia", "Subfamilia") if k in groups]
    if ("Cliente" in levels and (source != "ireks" or client)):
        raise ValueError("Agrupación no disponible para esta selección.")
    igsa = source == "igsa"
    customers = source == "clientes"
    manufacturers = service.list_filter_manufacturers_igsa() if igsa else service.list_filter_manufacturers()
    families = service.list_filter_families_igsa("") if igsa else service.list_filter_families("")
    subs = service.list_filter_subfamilies_igsa("") if igsa else service.list_filter_subfamilies("")
    makers = {m.fabricante_id: m.fabricante_nombre for m in manufacturers}
    family = {f.articulo_familia_id: f.articulo_familia_nombre for f in families}
    sub = {s.articulo_subfamilia_id: s.articulo_subfamilia_nombre for s in subs}
    months = range(1, month + 1 if month else 13) if not month or accumulated else [month]
    buckets = defaultdict(lambda: [0.0] * 6)

    def add(r, m, amounts, offset=0):
        keys = {"Mes": f"{m:02}", "Cliente": getattr(r, "cliente_nombre", ""),
                "Fabricante": makers.get(r.fabricante_id), "Familia": family.get(r.familia_id),
                "Subfamilia": sub.get(r.subfamilia_id)}
        group = tuple(keys[k] or "Sin asignar" for k in levels)
        values = buckets[group, r.codigo, r.nombre]
        for i, amount in enumerate(amounts):
            values[offset+i] += amount

    if "Cliente" in levels:
        for j, y in enumerate((year-1, year)):
            for r in service.listar_detalle_ventas(year=y, month=month, acumulado=accumulated, limit=0, **filters):
                add(r, int(r.periodo[-2:]), (r.kilos, r.sc, r.ventas), j*3)
    else:
        for m in months if "Mes" in levels else [month]:
            acc = accumulated and "Mes" not in levels
            if customers:
                for r in service.listar_resumen_anual_clientes(year=year, cliente_id=client,
                        month_from=1 if acc else m or 1, month_to=m or 12, **filters):
                    add(r, m, (r.kg_prev, r.unidades_prev, r.euros_prev, r.kg_curr, r.unidades_curr, r.euros_curr))
            else:
                method = service.listar_resumen_anual_igsa if igsa else service.listar_resumen_anual
                params = filters if igsa else dict(filters, cliente_id=client)
                for r in method(year=year, month=m, acumulado=acc, **params):
                    add(r, m, (r.kilos_prev, r.sc_prev, r.ventas_prev, r.kilos_curr, r.sc_curr, r.ventas_curr))
    if not buckets:
        raise ValueError("No hay datos para exportar.")

    return levels, buckets


def grouped(service, source, year, month, accumulated, client, filters, groups, subtotals):
    from itertools import groupby
    customers = source == "clientes"
    if not groups:
        raise ValueError("Selecciona una agrupación.")
    levels, buckets = sales_buckets(service, source, year, month, accumulated, client, filters, groups)

    def numbers(v):
        a, _, b, c, _, d = v
        return [*v, c-a, (c-a)*100/a if a else 0, d-b, (d-b)*100/b if b else 0]

    rows = []

    def emit(items, depth):
        total = [sum(buckets[i][j] for i in items) for j in range(6)]
        if depth == len(levels):
            for key in items:
                group, code, name = key
                rows.append([*group, code, name, *numbers(buckets[key])])
        else:
            for _, chunk in groupby(items, key=lambda k: k[0][depth]):
                emit(list(chunk), depth+1)
        if subtotals or not depth:
            rows.append([*items[0][0][:depth], *([""]*(len(levels)-depth)), "",
                         "Subtotal" if depth else "TOTAL", *numbers(total)])
    emit(sorted(buckets), 0)
    headers = [*levels, "Código", "Producto"]
    for y in (year-1, year):
        headers.extend([f"Kg {y}", ("Uds. " if customers else "S/C ") + str(y), f"€ {y}"])
    return export("excel", f"Ventas {source.upper()} {year}", headers+["Δ kg", "Δ kg %", "Δ €", "Δ € %"], rows)


def raw_workbook():
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter

    book = Workbook()
    book.remove(book.active)
    schema = inspect(engine)
    for table, title in (("ventas_import_lotes", "Ventas import lotes"), ("ventas_mensuales_raw", "Ventas mensuales raw")):
        if not schema.has_table(table):
            continue
        columns = [r["name"] for r in schema.get_columns(table)]
        ws = book.create_sheet(title)
        ws.append(columns)
        ws.freeze_panes = "A2"
        widths = [max(10, len(name)) for name in columns]
        for cell in ws[1]:
            cell.font = Font(bold=True, color="FF14213D")
            cell.fill = PatternFill("solid", fgColor="E8EEF7")
        for row in SalesToolsService().read_table_rows(table, columns):
            values = []
            for i, value in enumerate(row):
                if isinstance(value, bytes):
                    value = value.decode("utf8", errors="replace")
                if isinstance(value, str) and value.startswith("="):
                    value = "'" + value
                widths[i] = max(widths[i], len(str(value)))
                values.append(value)
            ws.append(values)
        for i, width in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = min(width + 2, 42)
    if not book.worksheets:
        raise ValueError("No hay tablas de ventas IREKS para exportar.")
    return book


def export_raw():
    import os
    from uuid import uuid4
    from app.services.report_export_service import ReportExportService

    book = raw_workbook()
    path = ReportExportService().default_path("Ventas_IREKS_" + uuid4().hex[:10], "xlsx", folder="sales")
    path.parent.mkdir(parents=True, exist_ok=True)
    book.save(path)
    os.startfile(str(path))
    record("export", "Ventas IREKS", SalesOpResult(True, str(path)))
    return {"path": str(path)}

"""Documento de ventas compartido por la vista previa y la escritura del libro."""
from itertools import groupby
import re
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.sales_workspace import sales_buckets

LEVELS = ("Mes", "Cliente", "Fabricante", "Familia", "Subfamilia")
MONTHS = "Anual Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre".split()
COLORS = ("DEE9FC", "EAE2FA", "DBF2E8", "FFF0D6", "FBE3EA")


def comparison(values, include_free):
    a, free_a, b, c, free_c, d = values
    if include_free:
        a += free_a
        c += free_c
    return [*values, c-a, (c-a)*100/a if a else 0, d-b, (d-b)*100/b if b else 0]


def preview(service, q, filters):
    customers = q.source == "clientes"
    include_free = not customers and q.screen is None
    levels = [k for k in LEVELS if k in q.groups] if q.screen is None else []
    if set(q.groups) - set(LEVELS):
        raise ValueError("Agrupación desconocida.")
    headers = ["Código", "Producto"]
    for year in (q.year-1, q.year):
        headers.extend([f"Kg {year}", ("Uds. " if customers else "S/C ") + str(year), f"€ {year}"])
    headers.extend(["Δ kg", "Δ kg %", "Δ €", "Δ € %"])
    period = MONTHS[q.month]
    if q.acumulado and q.month:
        period = "Hasta " + period
    title = f"Ventas {q.source.upper()} · {period} {q.year}"
    criteria = [q.filter_labels or "Todos los productos"]
    rows = []

    def append(kind, cells, level=0):
        rows.append(dict(kind=kind, cells=cells, level=level))

    def total(items, title, kind, level=0):
        sums = [sum(r[i] for r in items) for i in range(2, 8)]
        append(kind, ["", title, *comparison(sums, include_free)], level)

    if q.screen is not None:
        criteria.append("Orden de pantalla")
        items = [list(row) for row in q.screen]
        if not items:
            raise ValueError("No hay filas para exportar.")
        for row in items:
            append("item", row)
    else:
        criteria.extend([" › ".join(levels) or "Sin agrupar", headers[q.sort] + (" ↓" if q.desc else " ↑")])
        if include_free:
            criteria.append("Δ kg incluye S/C")
        _, buckets = sales_buckets(service, q.source, q.year, q.month, q.acumulado, q.cliente_id, filters, levels)
        pairs = [(group, [code, name, *comparison(values, include_free)])
                 for (group, code, name), values in buckets.items()]
        pairs.sort(key=lambda p: p[0])
        items = [row for _, row in pairs]

        def emit(part, depth):
            if depth == len(levels):
                def order(pair):
                    value = pair[1][q.sort]
                    if q.sort == 0:
                        return [int(v) if v.isdecimal() else v.casefold()
                                for v in re.split(r"(\d+)", str(value or ""))]
                    return str(value or "").casefold() if q.sort == 1 else value
                for _, row in sorted(part, key=order, reverse=q.desc):
                    append("item", row)
                return
            for name, chunk in groupby(part, lambda p: p[0][depth]):
                children = list(chunk)
                level = LEVELS.index(levels[depth])
                if level == 0:
                    name = MONTHS[int(name)]
                append("group", [f"{levels[depth]} · {name}"], level)
                emit(children, depth+1)
                if q.subtotals:
                    total([r for _, r in children], "Total " + name, "subtotal", level)
        emit(pairs, 0)
    total(items, "TOTAL GENERAL", "total")
    return dict(title=title, subtitle=" · ".join(criteria), headers=headers, rows=rows,
                name=f"Ventas_{q.source.upper()}_{period.replace(' ', '_')}_{q.year}.xlsx")


def workbook(data):
    book = Workbook()
    ws = book.active
    ws.title = "Ventas"
    ws.freeze_panes = "C4"
    widths = [12, 25] + [14]*10
    fills = {}

    def line(values, kind, level=0):
        ws.append(values)
        n = ws.max_row
        span = kind in ("title", "subtitle", "group")
        if span:
            ws.merge_cells(start_row=n, end_row=n, start_column=1, end_column=12)
        ws.row_dimensions[n].height = 36 if kind == "subtitle" else 21
        for i, value in enumerate(values):
            cell = ws.cell(n, i+1)
            if isinstance(value, str):
                cell.data_type = "s"
            color = "233753"
            fill = "FFFFFF" if n % 2 else "F3F7FB"
            if kind == "title":
                fill, color = "304A7E", "FFFFFF"
            elif kind == "header":
                fill = "445888" if i < 2 else "705593" if i < 5 else "367257" if i < 8 else "45546B"
                color = "FFFFFF"
            elif kind in ("group", "subtotal"):
                fill = COLORS[level]
            elif kind == "total":
                fill = "D4E3FC"
            if isinstance(value, (float, int)):
                suffix = ' "€"' if i in (4, 7, 10) else ' "%"' if i in (9, 11) else ""
                cell.number_format = "#,##0.00" + suffix
                if value < 0:
                    color = "AD263C"
                elif i >= 8 and value > 0:
                    color = "17704F"
            if fill not in fills:
                fills[fill] = PatternFill("solid", fgColor="FF" + fill.upper())
            cell.fill = fills[fill]
            cell.font = Font(name="Calibri", size=11, bold=kind not in ("item", "subtitle"), color="FF" + color)
            cell.alignment = Alignment(vertical="center", horizontal="left" if i < 2 else "right",
                                       wrap_text=kind == "subtitle")
            if not span:
                widths[i] = max(widths[i], len(str(value))+3 if isinstance(value, str) else len(f"{value or 0:,.2f}")+5)
    line([data["title"]], "title")
    line([data["subtitle"]], "subtitle")
    line(data["headers"], "header")
    for entry in data["rows"]:
        line(entry["cells"], entry["kind"], entry["level"])
    for i, size in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = min(60, size)
    return book

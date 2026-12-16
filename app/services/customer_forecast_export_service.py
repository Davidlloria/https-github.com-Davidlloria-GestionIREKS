"""Export the current forecast as a formatted, static Excel snapshot."""
from decimal import Decimal
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter


COLUMNS = ("Producto IREKS", "Lote", "Envases", "Tarifa €/envase", "Importe €",
           "Entrega prevista", "Caducidad", "Estado", "Cód. distribuidor", "€/kg", "Stock consultado")
OUTPUT_ORDER = (8, 0, 1, 2, 9, 3, 4, 5, 6, 10, 7)


def export_forecast_excel(path, customer_name, tariff, year, rows, kind="Previsión", columns=tuple(range(8))):
    if not rows:
        raise ValueError("La previsión no contiene artículos.")
    if not columns:
        raise ValueError("Selecciona alguna columna.")
    last = get_column_letter(len(columns))
    wb = Workbook()
    ws = wb.active
    ws.title = kind
    ws.append([f"{kind} · {customer_name}"])
    ws.merge_cells(f"A1:{last}1")
    ws["A1"].font = Font(size=16, bold=True, color="17365C")
    priced = any(c in columns for c in (3, 4, 9))
    ws.append([f"Tarifa {tariff} · {year} · Importes sin impuestos ni transporte" if priced else "Disponibilidad orientativa"])
    ws.merge_cells(f"A2:{last}2")
    ws.append([COLUMNS[c] for c in columns])
    for cell in ws[3]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="2563EB")
    total = Decimal("0.00")
    missing = 0
    for source in rows:
        row = list(source)
        if row[4] is None and priced:
            missing += 1
            row[7] = " · ".join(filter(None, [row[7], "Sin tarifa; importe pendiente"]))
        else:
            total += Decimal(str(row[4] or 0))
        row[5] = row[5] or "Pendiente"
        row[6] = row[6] or "Pendiente"
        ws.append([row[c] for c in columns])
        index = ws.max_row
        for position, column in enumerate(columns, 1):
            if column in (3, 4, 9):
                ws.cell(index, position).number_format = '#,##0.00 "€"' if column == 4 else '#,##0.00#### "€"'
            elif column in (5, 6):
                ws.cell(index, position).number_format = "dd/mm/yyyy"
        for cell in ws[index]:
            cell.alignment = Alignment(vertical="center", wrap_text=True)
        ws.row_dimensions[index].height = 32
    last_data_row = ws.max_row
    if 4 in columns:
        label = "Subtotal valorado (incompleto)" if missing else "Total"
        position = columns.index(4) + 1
        if position == 1:
            ws.append([label])
        values = [None] * len(columns)
        if position > 1:
            values[0] = label
        values[position - 1] = total
        ws.append(values)
        ws.cell(ws.max_row, position).number_format = '#,##0.00 "€"'
        for cell in ws[ws.max_row]:
            cell.font = Font(bold=True, color="17365C")
    ws.append(["Stock informativo; este documento no reserva existencias."])
    ws.merge_cells(start_row=ws.max_row, start_column=1, end_row=ws.max_row, end_column=len(columns))
    # User/catalogue text must remain literal even when it begins with '='.
    for row in ws:
        for cell in row:
            if isinstance(cell.value, str):
                cell.data_type = "s"
    widths = (42, 19, 12, 19, 18, 20, 20, 42, 24, 16, 23)
    for column, key in enumerate(columns, 1):
        width = max(widths[key], 75 / len(columns))
        ws.column_dimensions[get_column_letter(column)].width = width
    ws.freeze_panes = "A4"
    ws.auto_filter.ref = f"A3:{last}{last_data_row}"
    ws.sheet_view.showGridLines = False
    ws.print_options.horizontalCentered = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = "1:3"
    ws.print_area = ws.dimensions
    out = Path(path)
    wb.save(out)
    return out

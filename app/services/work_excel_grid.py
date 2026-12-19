"""Read cell data and an allowlist of styles from Excel's local range export."""
from html.parser import HTMLParser
from pathlib import Path
import re

from openpyxl.utils import get_column_letter
from pydantic import BaseModel


class Cell(BaseModel):
    text: str = ""
    style: dict[str, str]
    colspan: int = 1
    rowspan: int = 1


class Grid(BaseModel):
    widths: list[int]
    heights: list[int]
    rows: list[list[Cell]]


_PROPERTIES = {
    "color", "font-size", "font-family", "font-weight", "font-style", "text-decoration",
    "background-color", "text-align", "vertical-align", "white-space", "border",
    "border-top", "border-bottom", "border-left", "border-right",
}


def cell_style(css):
    result = {}
    for declaration in css.split(";"):
        key, _, value = declaration.partition(":")
        key = key.strip().lower()
        if key == "background":
            key = "background-color"
        value = " ".join(value.split())
        if key not in _PROPERTIES or not re.fullmatch(r"""[\w .,#%'"-]+""", value):
            continue
        if value.lower() in {"general", "windowtext", "window", "none transparent"}:
            continue
        prop = re.sub(r"-([a-z])", lambda match: match[1].upper(), key)
        result[prop] = value
    return result


class ExcelTable(HTMLParser):
    def __init__(self, html):
        super().__init__()
        stylesheet = html.partition("</style>")[0]
        self.styles = {name: cell_style(css) for name, css in
                       re.findall(r"\.(xl\d+)\s*\{([^}]*)\}", stylesheet)}
        self.grid = Grid(widths=[], heights=[], rows=[])
        self.cell = None
        self.in_row = False
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "col":
            width = int(a.get("width", 70))
            self.grid.widths.extend([width] * min(50, int(a.get("span", 1))))
        elif tag == "tr":
            height = int(a.get("height", 20))
            self.in_row = height > 0
            if self.in_row:
                self.grid.heights.append(height)
                self.grid.rows.append([])
        elif tag == "td" and self.in_row:
            style = self.styles.get(a.get("class"), {}).copy()
            style.update(cell_style(a.get("style", "")))
            if a.get("align") in ("right", "left", "center"):
                style["textAlign"] = a["align"]
            self.cell = Cell(style=style, colspan=int(a.get("colspan", 1)), rowspan=int(a.get("rowspan", 1)))
            self.grid.rows[-1].append(self.cell)
        elif tag == "br" and self.cell:
            self.cell.text += "\n"

    def handle_data(self, data):
        if self.cell:
            self.cell.text += re.sub(r"\r?\n\s*", " ", data)

    def handle_endtag(self, tag):
        if tag == "td":
            self.cell = None
        elif tag == "tr":
            self.in_row = False


def excel_grid(book, name: str, output: Path):
    used = book.Worksheets(name).UsedRange
    last_row = used.Row + used.Rows.Count - 1
    last_col = used.Column + used.Columns.Count - 1
    end = f"{get_column_letter(min(50, max(8, last_col)))}{min(500, max(30, last_row))}"
    # xlSourceRange, xlHtmlStatic. The destination is always a private local temp file.
    book.PublishObjects.Add(4, str(output), name, f"A1:{end}", 0).Publish(True)
    if output.stat().st_size > 16 * 1024**2:
        raise ValueError("Hoja demasiado grande")
    data = output.read_bytes()
    charset = re.search(rb"charset=([\w-]+)", data[:1024], re.I)
    encoding = charset[1].decode("ascii") if charset else "utf-8"
    grid = ExcelTable(data.decode(encoding, errors="replace")).grid
    if not grid.widths or not grid.rows:
        raise ValueError("No se pudo obtener la cuadrícula")
    return grid, last_row > 500 or last_col > 50

"""Read-only extracts for Trabajo. Never automate Office or execute macros."""
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile, BadZipFile

from openpyxl import load_workbook

LIMIT = 100000


def word_text(archive):
    info = archive.getinfo("word/document.xml")
    if info.file_size > 12 * 1024**2:
        raise ValueError("Documento demasiado grande")
    root = ET.fromstring(archive.read(info))
    lines = []
    for paragraph in root.iter():
        if paragraph.tag.endswith("}p"):
            lines.append("".join(node.text or "" for node in paragraph.iter() if node.tag.endswith("}t")))
    text = "\n".join(lines)
    return dict(kind="word", content=text[:LIMIT], truncated=len(text) > LIMIT)


def spreadsheet(path, sheet):
    book = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        visible = [ws for ws in book.worksheets if ws.sheet_state == "visible"]
        ws = visible[sheet]
        rows = []
        truncated = (ws.max_row or 0) > 500 or (ws.max_column or 0) > 50
        remaining = 250000
        for values in ws.iter_rows(max_row=min(ws.max_row or 500, 500),
                                   max_col=min(ws.max_column or 50, 50), values_only=True):
            row = ["" if v is None else str(v) for v in values]
            remaining -= sum(map(len, row))
            if remaining < 0:
                truncated = True
                break
            rows.append(row)
        while rows and not any(rows[-1]):
            rows.pop()
        return dict(kind="excel", content="", sheets=[s.title for s in visible], rows=rows, truncated=truncated)
    finally:
        book.close()


def legacy_text(path):
    import pythoncom
    from win32com.ifilter import ifilter as f

    pythoncom.CoInitialize()
    try:
        reader = f.LoadIFilter(str(path))
        reader.Init(f.IFILTER_INIT_APPLY_INDEX_ATTRIBUTES)
        chunks = []
        size = 0
        for _ in range(10000):
            if size >= LIMIT:
                break
            try:
                if reader.GetChunk()[2] != f.CHUNK_TEXT:
                    continue
                while size < LIMIT:
                    part = reader.GetText()
                    if not part:
                        break
                    chunks.append(part)
                    size += len(part) + 1
            except pythoncom.com_error as exc:
                if exc.hresult == f.FILTER_E_END_OF_CHUNKS:
                    break
                if exc.hresult not in (f.FILTER_E_NO_MORE_TEXT, f.FILTER_E_NO_TEXT):
                    raise
        if not chunks:
            raise ValueError("Sin texto")
        return dict(kind="text", content="\n".join(chunks)[:LIMIT], truncated=size >= LIMIT)
    except pythoncom.com_error as exc:
        raise ValueError("Filtro de Windows no disponible") from exc
    finally:
        reader = None
        pythoncom.CoUninitialize()


def office_preview(path: Path, sheet: int):
    suffix = path.suffix.lower()
    if suffix in {".doc", ".xls"}:
        return legacy_text(path)
    try:
        with ZipFile(path) as archive:
            if sum(info.file_size for info in archive.infolist()) > 80 * 1024**2:
                raise ValueError("Documento demasiado grande")
            if suffix in {".docx", ".docm"}:
                return word_text(archive)
        return spreadsheet(path, sheet)
    except (KeyError, BadZipFile, ET.ParseError) as exc:
        raise ValueError("Documento no válido") from exc

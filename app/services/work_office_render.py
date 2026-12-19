"""Render Word print layouts and Excel grids locally without modifying the source."""
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock

_office_lock = Lock()


def office_render(path: Path, sheet: int):
    with _office_lock:
        stat = path.stat()
        return _convert(path, sheet, stat.st_mtime_ns, stat.st_size)


@lru_cache(maxsize=2)
def _convert(path: Path, sheet: int, modified: int, size: int):
    import pythoncom
    from win32com.client import DispatchEx

    excel = path.suffix.lower().startswith(".xls")
    pythoncom.CoInitialize()
    try:
        with TemporaryDirectory(prefix="ireks-preview-") as folder:
            output = Path(folder) / "preview.pdf"
            app = DispatchEx("Excel.Application" if excel else "Word.Application")
            document = None
            names = None
            try:
                app.Visible = False
                app.AutomationSecurity = 3  # msoAutomationSecurityForceDisable
                app.DisplayAlerts = 0
                if excel:
                    app.EnableEvents = False
                    document = app.Workbooks.Open(str(path), UpdateLinks=0, ReadOnly=True,
                                                  Password="", IgnoreReadOnlyRecommended=True, AddToMru=False)
                    names = [ws.Name for ws in document.Worksheets if ws.Visible == -1]
                    from app.services.work_excel_grid import excel_grid
                    grid, truncated = excel_grid(document, names[sheet], output.with_suffix(".htm"))
                    return grid, names, truncated
                else:
                    document = app.Documents.Open(str(path), ConfirmConversions=False, ReadOnly=True,
                                                  AddToRecentFiles=False, PasswordDocument="", Visible=False,
                                                  NoEncodingDialog=True)
                    document.ExportAsFixedFormat(str(output), 17)
            finally:
                try:
                    if document is not None:
                        document.Close(False)
                finally:
                    app.Quit()
            if output.stat().st_size > 50 * 1024**2:
                raise ValueError("Vista previa demasiado grande")
            return output.read_bytes(), None, False
    finally:
        pythoncom.CoUninitialize()

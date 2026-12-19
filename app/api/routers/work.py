"""Loopback-only file explorer for the desktop Trabajo directory."""
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from threading import Lock
from typing import Literal
import base64
import os

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict

from app.services.work_excel_grid import Grid
from app.services.work_files_service import WorkFilesError, WorkFilesService


def desktop_request(request: Request, response: Response) -> None:
    origins = {"http://127.0.0.1:5173", "http://localhost:5173"}
    if (request.headers.get("origin") not in origins
            or request.url.hostname not in {"127.0.0.1", "localhost"}):
        raise HTTPException(403, "Acceso restringido a la aplicación local.")
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/work", tags=["work"], dependencies=[Depends(desktop_request)])


def work_service() -> WorkFilesService:
    return WorkFilesService()


class Entry(BaseModel):
    name: str
    folder: bool
    size: int
    modified: float
    kind: str


class Branch(BaseModel):
    path: str
    folders: list[str]


class Listing(BaseModel):
    path: str
    items: list[Entry]
    ancestors: list[Branch]
    icons: dict[str, str]


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["create", "rename", "move", "recycle", "open"]
    path: str
    name: str = ""
    destination: str | None = None
    confirmed: bool = False


def relative(value: str) -> Path:
    if not value:
        return Path(".")
    parts = value.split("/")
    for part in parts:
        WorkFilesService._validated_name(part)
    return Path(*parts)


def key(path: Path, root: Path) -> str:
    return "" if path == root else path.relative_to(root).as_posix()


def children(directory: Path):
    for child in directory.iterdir():
        if not child.is_symlink() and not child.is_junction() and (child.is_dir() or child.is_file()):
            yield child


@lru_cache(maxsize=128)
def windows_icon(suffix: str) -> tuple[str, str]:
    """Resolve the Windows association by extension, without opening a document."""
    fallback = (suffix.lstrip(".").upper() or "Archivo", "")
    if os.name != "nt":
        return fallback
    try:
        from PIL import Image
        from win32com.shell import shell, shellcon
        import win32gui
        import ctypes
        from ctypes import wintypes

        flags = shellcon.SHGFI_ICON | shellcon.SHGFI_TYPENAME | shellcon.SHGFI_USEFILEATTRIBUTES
        ok, (icon, _, _, _, kind) = shell.SHGetFileInfo("item" + suffix, 128, flags)
        if not ok or not icon:
            return fallback
        try:
            screen = win32gui.GetDC(0)
            try:
                dc = win32gui.CreateCompatibleDC(screen)
                try:
                    bitmap = win32gui.CreateCompatibleBitmap(screen, 32, 32)
                    try:
                        previous = win32gui.SelectObject(dc, bitmap)
                        try:
                            win32gui.PatBlt(dc, 0, 0, 32, 32, 0x00000042)
                            win32gui.DrawIconEx(dc, 0, 0, icon, 32, 32, 0, None, 3)
                        finally:
                            win32gui.SelectObject(dc, previous)
                        buffer = ctypes.create_string_buffer(4096)
                        if ctypes.windll.gdi32.GetBitmapBits(wintypes.HBITMAP(int(bitmap)), 4096, buffer) != 4096:
                            return kind, ""
                        pixels = buffer.raw
                    finally:
                        win32gui.DeleteObject(bitmap)
                finally:
                    win32gui.DeleteDC(dc)
            finally:
                win32gui.ReleaseDC(0, screen)
        finally:
            win32gui.DestroyIcon(icon)
        image = Image.frombytes("RGBA", (32, 32), pixels, "raw", "BGRA")
        if not image.getchannel("A").getbbox():
            return kind, ""
        stream = BytesIO()
        image.save(stream, "PNG")
        return kind, "data:image/png;base64," + base64.b64encode(stream.getvalue()).decode("ascii")
    except Exception:
        # A missing shell association must not block browsing.
        return fallback


@router.get("")
def list_work(path: str = "", service: WorkFilesService = Depends(work_service)) -> Listing:
    try:
        requested = relative(path)
        current = service.checked_path(".", directory=True)
        ancestors = []
        for part in (*requested.parts, None):
            folders = sorted((p.name for p in children(current) if p.is_dir()), key=str.casefold)
            ancestors.append(Branch(path=key(current, service.root), folders=folders))
            if part is None or part not in folders:
                break
            current = service.checked_path(current / part, directory=True)
        entries = []
        icons = {}
        for child in children(current):
            folder = child.is_dir()
            stat = child.stat()
            kind, icon = ("Carpeta", "") if folder else windows_icon(child.suffix.lower())
            if icon:
                icons[kind] = icon
            entries.append(Entry(name=child.name, folder=folder, kind=kind,
                                 size=0 if folder else stat.st_size, modified=stat.st_mtime))
        return Listing(path=key(current, service.root), items=entries, ancestors=ancestors, icons=icons)
    except WorkFilesError as exc:
        raise HTTPException(400, str(exc)) from exc
    except OSError as exc:
        raise HTTPException(409, "No se pudo leer la carpeta. Actualiza y comprueba los permisos.") from exc


@router.post("/action")
def work_action(command: Command, service: WorkFilesService = Depends(work_service)) -> dict[str, bool]:
    try:
        path = relative(command.path)
        if command.action == "open":
            target = service.checked_path(path)
            if os.name != "nt":
                raise WorkFilesError("La apertura requiere Windows.")
            os.startfile(str(target))
        elif command.action == "create":
            service.create_folder(path, command.name)
        elif command.action == "move":
            if command.destination is None:
                raise WorkFilesError("Selecciona una carpeta de destino.")
            service.move(path, relative(command.destination))
        elif command.action == "rename":
            target = service.checked_path(path, allow_root=False)
            if (target.is_file() and target.suffix.casefold() != Path(command.name).suffix.casefold()
                    and not command.confirmed):
                raise WorkFilesError("Confirma el cambio de extensión.")
            service.rename(target, command.name)
        elif command.action == "recycle":
            if not command.confirmed:
                raise WorkFilesError("Confirma el envío a la Papelera.")
            service.recycle(path)
        return {"ok": True}
    except WorkFilesError as exc:
        raise HTTPException(400, str(exc)) from exc
    except OSError as exc:
        raise HTTPException(409, "Windows no pudo completar la operación. Comprueba los permisos.") from exc


class Preview(BaseModel):
    kind: Literal["image", "text", "pdf", "word", "excel"]
    content: str
    truncated: bool = False
    pages: int = 1
    sheets: list[str] | None = None
    rows: list[list[str]] | None = None
    grid: Grid | None = None


_render_lock = Lock()


@router.get("/preview")
def preview(path: str, page: int = Query(1, ge=1), sheet: int = Query(0, ge=0),
            formatted: bool = False, service: WorkFilesService = Depends(work_service)) -> Preview:
    try:
        target = service.checked_path(relative(path), allow_root=False)
        if not target.is_file():
            raise WorkFilesError("Selecciona un archivo.")
        suffix = target.suffix.lower()
        if suffix in {".txt", ".csv", ".md", ".log", ".json", ".xml"}:
            with target.open("rb") as source:
                data = source.read(65537)
            text = data[:65536].decode("utf-8-sig", errors="replace")
            return Preview(kind="text", content=text, truncated=len(data) > 65536)
        office = suffix in {".docx", ".docm", ".xlsx", ".xlsm", ".xls", ".doc"}
        if not office and suffix not in {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".pdf"}:
            raise HTTPException(415, "Formato sin vista previa.")
        if target.stat().st_size > 25 * 1024 * 1024:
            raise HTTPException(413, "Archivo demasiado grande para la vista previa.")
        pdf = sheets = None
        if office and formatted and os.name == "nt":
            from app.services.work_office_render import office_render
            import pythoncom
            try:
                rendered, sheets, truncated = office_render(target, sheet)
                if isinstance(rendered, Grid):
                    return Preview(kind="excel", content="", grid=rendered, sheets=sheets, truncated=truncated)
                pdf = rendered
            except (pythoncom.com_error, OSError, ValueError, AttributeError):
                # Keep the lightweight preview for unavailable Office or empty worksheets.
                pass
        if office and pdf is None:
            from app.services.work_office_preview import office_preview
            return Preview(**office_preview(target, sheet))
        pages = 1
        with _render_lock:
            if suffix == ".pdf" or pdf is not None:
                import fitz
                with (fitz.open(stream=pdf, filetype="pdf") if pdf else fitz.open(str(target))) as document:
                    pages = len(document)
                    current = document[page - 1]
                    scale = min(4, 2600 / max(current.rect.width, current.rect.height))
                    png = current.get_pixmap(matrix=fitz.Matrix(scale, scale)).tobytes("png")
            else:
                from PIL import Image, ImageOps
                with Image.open(target, formats=["PNG", "JPEG", "WEBP", "GIF", "BMP"]) as image:
                    if image.width * image.height > 30000000:
                        raise HTTPException(413, "Imagen demasiado grande.")
                    image.thumbnail((1400, 1400))
                    buffer = BytesIO()
                    ImageOps.exif_transpose(image).convert("RGBA").save(buffer, "PNG")
                    png = buffer.getvalue()
        return Preview(pages=pages, sheets=sheets, kind="pdf" if pdf or suffix == ".pdf" else "image",
                       content="data:image/png;base64," + base64.b64encode(png).decode("ascii"))
    except WorkFilesError as exc:
        raise HTTPException(400, str(exc)) from exc
    except HTTPException:
        raise
    except (OSError, RuntimeError, ValueError, IndexError, ZeroDivisionError, SyntaxError) as exc:
        raise HTTPException(422, "No se pudo generar la vista previa.") from exc

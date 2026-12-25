"""Exportación local de pedidos. Las rutas de Windows nunca se reciben del navegador."""
from dataclasses import dataclass
from hashlib import sha256
import os
from pathlib import Path, PureWindowsPath
import re
import secrets
import subprocess
import tempfile
from threading import Lock
from time import monotonic
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app.api.errors import bad_request
from app.services.order_export_service import OrderExportService

router = APIRouter(prefix="/excel")
PREFS = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "GestionIREKSReact"
history_lock = Lock()


@dataclass
class Export:
    actor: str
    pid: str
    folder: Path
    snapshot: dict
    expires: float
    saved: Path | None = None
    overwrite: tuple | None = None


_jobs: dict[str, Export] = {}


def preference(actor):
    return PREFS / ("excel-" + sha256(str(actor).encode()).hexdigest() + ".txt")


def last_folder(actor):
    try:
        path = Path(preference(actor).read_text(encoding="utf-8"))
        if path.is_absolute() and path.is_dir():
            return path.resolve()
    except (OSError, ValueError):
        pass
    docs = Path.home() / "Documents"
    return docs if docs.is_dir() else Path.home()


def choose_folder(current, description="Destino del pedido Excel"):
    # STA separado para no bloquear el bucle de la API ni crear otra aplicación Qt.
    script = """
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Windows.Forms
    [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
    $d=New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description=$env:IREKS_FOLDER_DESCRIPTION
    $d.SelectedPath=$env:IREKS_INITIAL_FOLDER
    $owner=New-Object System.Windows.Forms.Form
    $owner.ShowInTaskbar=$false
    $owner.Opacity=0
    $owner.TopMost=$true
    try {
      $owner.Show()
      if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Write($d.SelectedPath) }
    } finally { $owner.Dispose(); $d.Dispose() }
    """
    shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    result = subprocess.run([str(shell), '-NoProfile', '-STA', '-Command', script],
                            env={**os.environ, 'IREKS_FOLDER_DESCRIPTION': description, 'IREKS_INITIAL_FOLDER': str(current)},
                            capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, timeout=300)
    if result.returncode:
        raise bad_request("No se pudo abrir el selector de carpetas.")
    return result.stdout.decode("utf-8")


def workbook(pid):
    service = OrderExportService()
    try:
        book, name = service.build_order_workbook(pid)
        sheet = book["PEDIDO"]
        lines = [list(row) for row in sheet.iter_rows(min_row=10, max_col=5, values_only=True)
                 if isinstance(row[3], (int, float))]
        snapshot = dict(name=service.sanitize_filename(name), client=sheet["D5"].value,
                        day=sheet["D6"].value.isoformat(), number=sheet["D4"].value, lines=lines)
        return service, book, snapshot
    except (OSError, ValueError, RuntimeError) as exc:
        raise bad_request(exc) from exc


def lookup(request, token):
    job = _jobs.get(token)
    if not job or job.actor != request.state.actor or job.expires < monotonic():
        raise bad_request("La vista previa ha caducado. Vuelve a abrir Exportar.")
    return job


@router.put("/prepare/{pid}")
def prepare(pid: str, request: Request):
    _, _, snapshot = workbook(pid)
    actor = request.state.actor
    folder = last_folder(actor)
    token = secrets.token_urlsafe()
    with history_lock:
        for old in list(_jobs):
            if _jobs[old].expires < monotonic():
                del _jobs[old]
        if len(_jobs) >= 100:
            del _jobs[next(iter(_jobs))]
        _jobs[token] = Export(actor, pid, folder, snapshot, monotonic() + 1800)
    return {**snapshot, "folder": str(folder), "token": token}


@router.put("/folder/{token}")
def folder(token: str, request: Request):
    job = lookup(request, token)
    try:
        selected = choose_folder(job.folder)
        with history_lock:
            if selected and not job.saved:
                path = Path(selected).resolve(strict=True)
                if not path.is_dir():
                    raise bad_request("Carpeta no disponible.")
                job.folder = path
                job.overwrite = None
            return str(job.folder)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise bad_request("No se pudo seleccionar la carpeta.") from exc


class Destination(BaseModel):
    name: str = Field(min_length=1, max_length=230)
    replace: bool = False


def filename(value):
    stem = re.sub(r"(?i)\.xlsx$", "", value.strip())
    if (not stem or stem.endswith((".", " ")) or re.search(r'[<>:"/\\|?*\x00-\x1f]', stem)
            or PureWindowsPath(stem + ".xlsx").is_reserved()):
        raise bad_request("Nombre de archivo no válido.")
    return stem + ".xlsx"


def write_book(book, path, replace):
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".xlsx", delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        book.save(temp)
        if replace:
            os.replace(temp, path)
        elif os.name == "nt":
            temp.rename(path)  # En Windows nunca sustituye un archivo existente.
        else:
            os.link(temp, path)
    finally:
        temp.unlink(missing_ok=True)


@router.put("/save/{token}")
def save_excel(token: str, body: Destination, request: Request):
    with history_lock:
        job = lookup(request, token)
        if job.saved:
            raise bad_request("Ya se ha guardado este Excel.")
        service, book, current = workbook(job.pid)
        if current != job.snapshot:
            raise bad_request("El pedido ha cambiado. Vuelve a abrir Exportar.")
        path = job.folder / filename(body.name)
        try:
            if job.folder.resolve(strict=True) != job.folder or path.is_symlink():
                raise bad_request("Selecciona otro destino.")
            exists = path.exists()
            if exists:
                if not path.is_file():
                    raise bad_request("El nombre corresponde a una carpeta.")
                stat = path.stat()
                fingerprint = (path, stat.st_ino, stat.st_size, stat.st_mtime_ns)
                if not body.replace or job.overwrite != fingerprint:
                    job.overwrite = fingerprint
                    return {"exists": True, "file": str(path)}
            write_book(book, path, exists)
        except (OSError, ValueError) as exc:
            raise bad_request("No se pudo guardar el Excel. Revisa la carpeta y cierra el archivo si está abierto.") from exc
        job.saved = path
        result = {"file": str(path), "history": "", "marked": False, "warning": ""}
        try:
            pref = preference(job.actor)
            pref.parent.mkdir(parents=True, exist_ok=True)
            pref.write_text(str(job.folder), encoding="utf-8")
        except OSError:
            result["warning"] = "No se pudo recordar la carpeta. "
        try:
            history = service.save_order_excel_history(job.pid, book, current["name"])
            result["history"] = str(history)
        except Exception as exc:
            result["warning"] += f"Excel guardado. Falló el histórico. Pedido sin marcar. {exc}"
            return result
        try:
            service.mark_order_exported(job.pid)
            result["marked"] = True
        except Exception as exc:
            result["warning"] += f"Ambas copias guardadas. No se pudo actualizar el estado. {exc}"
        return result


@router.put("/open/{token}/{kind}")
def open_result(token: str, kind: Literal["file", "folder"], request: Request):
    job = lookup(request, token)
    path = job.saved
    if not path or not path.is_file() or path.is_symlink() or path.parent.resolve() != job.folder:
        raise bad_request("El archivo exportado no está disponible.")
    try:
        os.startfile(str(path if kind == "file" else path.parent))
    except OSError as exc:
        raise bad_request("No se pudo abrir el destino.") from exc
    return True

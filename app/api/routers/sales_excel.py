"""Previsualización y exportación local de Ventas por usuario."""
from dataclasses import dataclass
from datetime import datetime
import os
from pathlib import Path
from secrets import token_urlsafe
from subprocess import TimeoutExpired
from threading import Lock
from time import monotonic
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import Field, FiniteFloat

from app.api.deps import get_sales_annual_comparison_service
from app.api.errors import bad_request
from app.api.routers import order_excel as local
from app.api.routers.sales_workspace import Groups, Selection, checked
from app.services import sales_excel, sales_workspace
from app.services.sales_reconciliation_service import SalesOpResult

router = APIRouter(prefix="/excel")
lock = Lock()


@dataclass
class Job:
    actor: int
    data: dict
    folder: Path
    expiry: float
    saved: Path | None = None
    overwrite: tuple | None = None


jobs: dict[str, Job] = {}
ScreenRow = tuple[str, str, FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat,
                  FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat, FiniteFloat]


class Options(Groups):
    previous: str = ""
    sort: int = Field(7, ge=0, le=11)
    desc: bool = True
    screen: list[ScreenRow] | None = Field(None, max_length=50000)
    filter_labels: str = Field("", max_length=2048)


def lookup(request, token):
    job = jobs.get(token)
    if not job or job.actor != request.state.actor or job.expiry <= monotonic():
        raise bad_request("La vista previa ha caducado. Actualízala para continuar.")
    return job


@router.post("/preview")
def preview_excel(q: Options, request: Request, service=Depends(get_sales_annual_comparison_service)):
    actor = request.state.actor
    with checked():
        data = sales_excel.preview(service, q, Selection.model_validate(q.model_dump()).filters())
    return prepare(actor, data, q.previous)


@router.post("/tables")
def prepare_tables(request: Request):
    name = datetime.now().strftime("ventas_ireks_%Y%m%d_%H%M%S.xlsx")
    return prepare(request.state.actor, {"title": "Tablas IREKS", "raw": True, "name": name})


def prepare(actor, data, previous=""):
    token = token_urlsafe()
    folder = local.last_folder(f"sales-{actor}")
    with lock:
        for key in list(jobs):
            if jobs[key].expiry <= monotonic():
                del jobs[key]
        while len(jobs) >= 24:
            del jobs[next(iter(jobs))]
        old = jobs.get(previous)
        if old and old.actor == actor and not old.saved:
            folder = old.folder
            del jobs[previous]
        jobs[token] = Job(actor, data, folder, monotonic()+1800)
    return {**data, "token": token, "folder": str(folder)}


@router.post("/folder/{token}")
def choose_excel_folder(token: str, request: Request):
    job = lookup(request, token)
    try:
        selected = local.choose_folder(job.folder, "Destino del Excel de ventas")
        with lock:
            if selected and not job.saved:
                folder = Path(selected).resolve(strict=True)
                if not folder.is_dir():
                    raise bad_request("Carpeta no disponible.")
                job.folder = folder
                job.overwrite = None
            return str(job.folder)
    except (OSError, TimeoutExpired) as exc:
        raise bad_request("No se pudo seleccionar la carpeta.") from exc


@router.post("/save/{token}")
def save_sales_excel(token: str, body: local.Destination, request: Request):
    with lock, checked():
        job = lookup(request, token)
        if job.saved:
            raise ValueError("Este informe ya está guardado.")
        with sales_workspace.audit_failure("export", job.data["title"]):
            path = job.folder / local.filename(body.name)
            if job.folder.resolve(strict=True) != job.folder or path.is_symlink():
                raise ValueError("Selecciona otro destino.")
            replacing = path.exists()
            if replacing:
                if not path.is_file():
                    raise ValueError("El destino no es un archivo.")
                stat = path.stat()
                identity = (path, stat.st_ino, stat.st_size, stat.st_mtime_ns)
                if not body.replace or job.overwrite != identity:
                    job.overwrite = identity
                    return {"exists": True, "path": str(path)}
            book = sales_workspace.raw_workbook() if job.data.get("raw") else sales_excel.workbook(job.data)
            local.write_book(book, path, replacing)
        job.saved = path
        warnings = []
        try:
            pref = local.preference(f"sales-{job.actor}")
            pref.parent.mkdir(parents=True, exist_ok=True)
            pref.write_text(str(job.folder), encoding="utf-8")
        except OSError:
            warnings.append("No se pudo recordar la carpeta.")
        try:
            sales_workspace.record("export", job.data["title"], SalesOpResult(True, str(path)))
        except Exception:
            warnings.append("No se pudo registrar la exportación en el historial.")
        job.data = {}
        return {"path": str(path), "warning": " ".join(warnings)}


@router.post("/open/{token}/{kind}")
def open_sales_excel(token: str, kind: Literal["file", "folder"], request: Request):
    job = lookup(request, token)
    path = job.saved
    with checked():
        if not path or not path.is_file() or path.is_symlink() or path.parent.resolve() != job.folder:
            raise ValueError("El archivo ya no está disponible.")
        os.startfile(str(path if kind == "file" else path.parent))
    return True

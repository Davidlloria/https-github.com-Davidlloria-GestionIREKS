from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal

from fastapi import APIRouter, Depends, UploadFile
from pydantic import BaseModel, Field

from app.api.deps import get_sales_annual_comparison_service, get_sales_reconciliation_service
from app.api.errors import bad_request
from app.api.uploads import upload_to_temp_file_path
from app.services import sales_workspace as desk
from app.services.igsa_monthly_review_service import IgsaMonthlyReviewService
from app.services.igsa_sale_details_service import IgsaSaleDetailsService

router = APIRouter(prefix="/workspace")
Source = Literal["ireks", "igsa", "clientes"]


class Selection(BaseModel):
    source: Source
    year: int = Field(ge=1, le=9999)
    month: int = Field(0, ge=0, le=12)
    acumulado: bool = False
    cliente_id: str = ""
    producto_texto: str = ""
    fabricante_id: str = ""
    familia_id: str = ""
    subfamilia_id: str = ""

    def filters(self):
        return self.model_dump(exclude={"year", "month", "acumulado", "cliente_id", "source"})


@contextmanager
def checked():
    try:
        yield
    except (ValueError, OSError, KeyError) as exc:
        raise bad_request(exc) from exc


@router.get("/clientes")
def customers(q: Selection = Depends(), service=Depends(get_sales_annual_comparison_service)):
    rows = service.listar_resumen_anual_clientes(
        year=q.year, cliente_id=q.cliente_id, month_from=1 if q.acumulado else q.month or 1,
        month_to=q.month or 12, **q.filters())
    return {"items": rows}


@router.get("/monthly")
def monthly(q: Selection = Depends(), service=Depends(get_sales_annual_comparison_service)):
    return desk.monthly(service, q.source, q.year, q.cliente_id, q.filters())


@router.get("/buyers")
def buyers(year: int, article: str = "", code: str = "", name: str = "",
           service=Depends(get_sales_annual_comparison_service)):
    return service.listar_clientes_consumidores_producto(year, article, code, name)


@router.get("/igsa/{view}")
def igsa(view: Literal["history", "products", "compare", "detail"], article: str = "", code: str = "",
         q: Selection = Depends(), service=Depends(get_sales_annual_comparison_service)):
    with checked():
        return desk.igsa(service, view, q.year, q.month, q.acumulado, article, code, q.filters())


class Edit(BaseModel):
    articulo_id: str
    cantidad: float
    peso: float
    euros: float
    tipo: Literal["venta", "muestra", "promocion", "s/c"]


class Revision(BaseModel):
    expected: dict
    reason: str
    resolved: bool
    values: Edit | None = None


@router.patch("/igsa/{raw_id}")
def correct(raw_id: str, change: Revision, service=Depends(get_sales_annual_comparison_service)):
    with checked():
        IgsaSaleDetailsService(service._engine).correct(
            raw_id, change.expected, reason=change.reason, resolved=change.resolved,
            values=change.values.model_dump() if change.values else None)
        return {"ok": True}


@router.get("/history")
def history(action: Literal["all", "import", "export", "revert"] = "all"):
    return desk.history(action)


@router.get("/lots")
def lots(service=Depends(get_sales_reconciliation_service)):
    return service.list_clientes_import_lotes(limit=500)


@router.delete("/lots/{lot}")
def revert(lot: str, confirmation: str, service=Depends(get_sales_reconciliation_service)):
    if confirmation != lot:
        raise bad_request("Confirma el lote seleccionado.")
    with desk.audit_failure("revert", lot):
        result = service.delete_all_clientes_imports() if lot == "ALL" else service.delete_clientes_import_lote(lot)
    desk.record("revert", lot, result)
    if not result.ok:
        raise bad_request(result.message)
    return {"ok": True}


@router.post("/import/{source}")
async def transfer(source: Source, file: UploadFile, commit: bool = False, replace: bool = False,
                   service=Depends(get_sales_reconciliation_service)):
    suffixes = {".json"} if source == "ireks" else {".xlsx", ".xlsm"}
    with desk.audit_failure("import", f"{source} · {Path(file.filename or '').name}", commit):
        tmp = await upload_to_temp_file_path(file, field_name="Ventas", allowed_suffixes=suffixes)
        try:
            with TemporaryDirectory() as folder, checked():
                path = Path(folder) / Path(file.filename).name
                tmp.replace(path)
                return desk.transfer(service, path, source, commit, replace)
        finally:
            tmp.unlink(missing_ok=True)


@router.post("/review")
async def review(year: int, month: int, workbook: UploadFile, venta: UploadFile | None = None,
                 muestra: UploadFile | None = None, promocion: UploadFile | None = None):
    files = {}
    try:
        for key, upload in (("workbook", workbook), ("venta", venta), ("muestra", muestra), ("promocion", promocion)):
            if upload:
                files[key] = await upload_to_temp_file_path(upload, field_name=key,
                    allowed_suffixes={".xlsx", ".xlsm"} if key == "workbook" else {".pdf"})
        with checked():
            return IgsaMonthlyReviewService().compare(files["workbook"],
                {k: v for k, v in files.items() if k != "workbook"}, year=year, month=month)
    finally:
        for path in files.values():
            path.unlink(missing_ok=True)


class Question(Selection):
    question: str = Field(min_length=1, max_length=4000)
    articulo_id: str = ""


@router.post("/analysis")
def analysis(data: Question, service=Depends(get_sales_annual_comparison_service)):
    with checked():
        return desk.analysis(service, data.question, data.model_dump(exclude={"source", "question"}))


class Report(BaseModel):
    title: str = Field(max_length=180)
    headers: list[str] = Field(min_length=1, max_length=40)
    rows: list[list[str | int | float | None]]


@router.post("/report/{action}")
def report(action: Literal["excel", "pdf", "print"], data: Report):
    with checked(), desk.audit_failure("export", data.title):
        return desk.export(action, data.title, data.headers, data.rows)


class Groups(Selection):
    groups: list[str]
    subtotals: bool = True


@router.post("/grouped")
def grouped(q: Groups, service=Depends(get_sales_annual_comparison_service)):
    with checked(), desk.audit_failure("export", "Ventas agrupadas"):
        return desk.grouped(service, q.source, q.year, q.month, q.acumulado, q.cliente_id,
                            Selection.model_validate(q.model_dump()).filters(), q.groups, q.subtotals)


@router.post("/raw")
def raw():
    with checked(), desk.audit_failure("export", "Ventas IREKS"):
        return desk.export_raw()

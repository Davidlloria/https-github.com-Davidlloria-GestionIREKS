from datetime import date, datetime
from pathlib import Path
from threading import Lock
from typing import Literal
from zipfile import BadZipFile

from fastapi import APIRouter, Request, UploadFile
from pydantic import BaseModel, Field, FiniteFloat

from app.api.errors import bad_request
from app.api.routers import order_excel
from app.api.uploads import upload_to_temp_file_path
from app.services import warehouse_workspace as desk
from app.services.inventory_review_service import InventoryReviewService
from app.services.monthly_orders_service import MonthlyOrdersService
from app.services.warehouse_history_flow_service import WarehouseHistoryFlowService
from app.services.warehouse_settings_service import WarehouseSettingsService

router = APIRouter(prefix="/workspace")
writes = Lock()


@router.get("/locations")
def locations():
    return desk.warehouses()


@router.get("/ledger")
def ledger(scope: str = ""):
    return desk.workspace(scope)


@router.get("/monthly")
def monthly(scope: str = "", year: int = 0, article: str = ""):
    service = MonthlyOrdersService()
    if article:
        return service.product_order_details_for(articulo_id=article, almacen_id=scope)
    years = service.available_years_for(almacen_id=scope)
    selected = year or max(years, default=date.today().year)
    return dict(years=years, year=selected,
                rows=service.annual_product_matrix_for(year=selected, almacen_id=scope, search=""))


@router.get("/history")
def history(scope: str = "", selected: str = ""):
    flow = WarehouseHistoryFlowService()
    if selected:
        return flow.load_history_detail(selected)
    return flow.load_history(scope).rows


class Minimum(BaseModel):
    units: FiniteFloat = Field(ge=0, le=999999)


@router.put("/minimum")
def minimum(body: Minimum):
    WarehouseSettingsService().save(body.units)
    return True


class Move(BaseModel):
    mode: Literal["in", "out"]
    articulo_id: str
    fecha_pedido: date
    cantidad: FiniteFloat = Field(gt=0)
    articulo_lote: str = ""
    articulo_caducidad: date | None = None
    motivo: str = Field(pattern=r"^[^|]+$")
    usuario: str = Field(pattern=r"^[^|]+$")
    observacion: str = ""


def execute(fn, *args):
    with writes:
        try:
            return fn(*args)
        except (ValueError, OSError) as exc:
            raise bad_request(exc) from exc


@router.post("/manual")
def create(scope: str, body: Move):
    return execute(desk.movement, scope, body)


@router.patch("/manual/{identity}")
def edit(scope: str, identity: int, body: Move):
    return execute(desk.movement, scope, body, identity)


@router.delete("/manual/{identity}")
def reverse(scope: str, identity: int):
    return execute(desk.movement, scope, None, identity)


class Count(BaseModel):
    article: str
    lot: str
    expiry: date | None
    expected: FiniteFloat
    count: FiniteFloat = Field(ge=0)


class Batch(BaseModel):
    rows: list[Count]
    counter: str = ""
    approver: str = ""


@router.post("/prepare")
def prepare(scope: str, body: Batch):
    return execute(desk.counts, scope, body.rows)


@router.post("/adjustments")
def apply(scope: str, body: Batch):
    return execute(desk.counts, scope, body.rows, body.counter, body.approver, True)


@router.post("/read")
async def read(scope: str, file: UploadFile, cutoff: date | None = None):
    path = await upload_to_temp_file_path(file, field_name="Inventario", allowed_suffixes={".xlsx", ".xlsm"})
    try:
        if cutoff:
            return InventoryReviewService().compare(path, scope, cutoff)
        return desk.import_counts(path)
    except (ValueError, OSError, KeyError, BadZipFile, IndexError, TypeError) as exc:
        raise bad_request(f"No se pudo leer el inventario. {exc}") from exc
    finally:
        path.unlink(missing_ok=True)


@router.post("/excel")
def excel(request: Request, scope: str = "", selected: str = "", history: bool = False, filename: str = ""):
    book = execute(desk.workbook, scope, selected, history)
    destination = order_excel.filename(filename) if filename else ""
    folder = order_excel.choose_folder(order_excel.last_folder(f"warehouse-{request.state.actor}"), "Destino del inventario")
    if not folder:
        return ""
    name = "Historial" if selected or history else "Conteo"
    path = Path(folder) / (destination or f"{name}_{datetime.now():%Y%m%d_%H%M%S_%f}.xlsx")
    if path.exists():
        raise bad_request("Ya existe ese archivo. Elige otro nombre.")
    execute(order_excel.write_book, book, path, False)
    return str(path)

from contextlib import contextmanager
from typing import Literal

from fastapi import APIRouter, UploadFile, Query
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError

from app.api.errors import bad_request, not_found, conflict
from app.api.uploads import upload_to_temp_file_path
from app.schemas.ingredients import NutritionValues
from app.services import product_workspace_service as workspace
from app.services.ingredient_ireks_service import IngredientIreksService
from app.services.document_product_link_service import DocumentProductLinkService
from app.services.warehouse_reference_service import WarehouseReferenceService
from app.services.whatsapp_share_service import WhatsAppShareService

router = APIRouter(prefix="/products")
Kind = Literal["fabricante", "familia", "subfamilia", "envase"]


@contextmanager
def checked():
    try:
        yield
    except IntegrityError as exc:
        raise conflict("Ya existe el registro o tiene dependencias.") from exc
    except (ValueError, RuntimeError, OSError) as exc:
        raise bad_request(exc) from exc


@router.get("/activity/{row_id}/{section}")
def activity(row_id: int, section: Literal["stock", "orders", "customers"],
             year: int | None = Query(None, ge=1901, le=9999), warehouse: str = ""):
    product = IngredientIreksService().api_detail_payload(row_id)
    if product is None:
        raise not_found("Producto no encontrado")
    with checked():
        return workspace.activity(product, section, year, warehouse)


@router.get("/order-history/{row_id}")
def product_order_history(row_id: int):
    product = IngredientIreksService().api_detail_payload(row_id)
    if product is None:
        raise not_found("Producto no encontrado")
    return workspace.product_order_history(product.articulo_id)


@router.put("/nutrition")
def nutrition(values: NutritionValues):
    data = values.model_dump(exclude={"articulo_id"})
    if not values.articulo_id or any(v < 0 for v in data.values()):
        raise bad_request("Revisa los valores nutricionales.")
    with checked():
        IngredientIreksService().save_nutrition(values.articulo_id, data)


class CatalogEntry(BaseModel):
    name: str
    code: str = ""
    parent: str = ""
    previous: str = ""


@router.post("/catalog/{kind}")
def add_entry(kind: Kind, entry: CatalogEntry):
    with checked():
        workspace.change_catalog(kind, **entry.model_dump())


@router.put("/catalog/{kind}/{identity}")
def update_entry(kind: Kind, identity: str, entry: CatalogEntry):
    with checked():
        workspace.change_catalog(kind, identity=identity, **entry.model_dump())


@router.delete("/catalog/{kind}/{identity}")
def remove_entry(kind: Kind, identity: str, parent: str = ""):
    with checked():
        workspace.remove_catalog(kind, identity, parent)


@router.post("/import/{kind}")
async def load_catalog(kind: Literal["productos", "fabricantes", "familias",
                                     "subfamilias", "envases"], file: UploadFile):
    path = await upload_to_temp_file_path(file, field_name="Catálogo", allowed_suffixes={".csv", ".xlsx", ".json"})
    try:
        with checked():
            return workspace.import_catalog(kind, path)
    finally:
        path.unlink(missing_ok=True)


class Reference(BaseModel):
    articulo_id: str
    distribuidor_id: str
    articulo_referencia_distribuidor: str
    articulo_descripcion_distribuidor: str


@router.get("/references")
def references():
    return WarehouseReferenceService().list_references()


@router.put("/references")
def save_reference(row: Reference):
    with checked():
        WarehouseReferenceService().upsert_reference(row.model_dump())


@router.get("/documents/{aid}")
def documents(aid: str):
    with checked():
        return DocumentProductLinkService().list_product_documents(aid)


@router.get("/library")
def sheets():
    with checked():
        return workspace.sheets()


@router.get("/recipients")
def recipients():
    return WhatsAppShareService().list_recipients()


@router.get("/check/{aid}/{doc}")
def check(aid: str, doc: str):
    with checked():
        return DocumentProductLinkService().check_manual_link(aid, doc)


@router.put("/link/{aid}/{doc}")
def link(aid: str, doc: str, reviewed: bool = False):
    with checked():
        DocumentProductLinkService().link_manual(aid, doc, reviewed=reviewed)


class DocumentAction(BaseModel):
    ids: list[str] = Field(min_length=1)
    recipients: list[str] = []
    subject: str = ""
    body: str = ""
    signature: bool = True
    phone: str = ""


@router.put("/documents/{command}")
def use_docs(command: Literal["open", "folder", "mail", "chat"], data: DocumentAction):
    with checked():
        workspace.use_documents(command, **data.model_dump())


class Listing(BaseModel):
    prompt: str = Field(min_length=1, max_length=2000)
    ids: list[int]
    preview: dict | None = None


@router.put("/reports/{action}")
def report(action: Literal["preview", "xlsx", "pdf", "print"], body: Listing):
    with checked():
        return workspace.listing(body.prompt, body.ids, action, body.preview)

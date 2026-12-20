"""Operations for the desktop order workspace, protected by the orders router."""
import base64
import json
import os
import tempfile
from contextlib import contextmanager
from datetime import date
from typing import Literal

from fastapi import APIRouter, UploadFile, Form
from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import Session, select

from app.api.routers import order_excel, order_outlook
from app.api.errors import bad_request, not_found
from app.api.uploads import upload_to_temp_file_path
from app.core.database import engine
from app.models import PedidoRecepcionCambio
from app.models import Pedido, AlbaranItem, PedidoRecepcionRevision, PedidoIncidenciaImagen, PedidoFaltante
from app.services.order_desk import ledger
from app.services.order_delivery_preview import delivery_preview
from app.services.order_invoice_preview import invoice_import
from app.services.order_invoice_edit import invoice_view
from starlette.concurrency import run_in_threadpool
from app.services.order_document_import_service import OrderDocumentImportService
from app.services.order_export_service import OrderExportService
from app.services.order_incident_service import OrderIncidentService, MAX_IMAGE_BYTES, ALLOWED_IMAGE_SUFFIXES
from app.services.order_mail_flow_service import OrderMailFlowService
from app.services.order_receipt_assignment_service import (
    ReceiptAssignmentService, reserved_units, receipt_candidates, receipt_fingerprint, save_receipt_split, sync_receipt_pending)
from app.services.order_query_service import OrderQueryService
from app.services.order_service import OrderService
from app.services.order_shortage_service import OrderShortageService
from app.services.orders_mail_settings_service import OrdersMailSettingsService

router = APIRouter(prefix="/desk")
router.include_router(order_excel.router)
router.include_router(order_outlook.router)


@router.post("/keyboard")
def open_keyboard():
    """Launch only the installed Windows accessibility keyboard."""
    try:
        os.startfile(os.path.join(os.environ["SystemRoot"], "System32", "osk.exe"))
    except (AttributeError, KeyError, OSError) as exc:
        raise bad_request(ValueError("No se pudo abrir el teclado de Windows. Usa Win + Ctrl + O.")) from exc
    return {"opened": True}


@router.get("/data")
def data():
    return ledger()


@contextmanager
def validated():
    try:
        yield
    except (ValueError, RuntimeError) as exc:
        raise bad_request(exc) from exc


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Split(Input):
    version: int
    fingerprint: str
    allocations: dict[str, float]
    excess: float


@router.get("/review/{item_id}")
def review(item_id: str):
    with Session(engine) as db:
        item = db.get(AlbaranItem, item_id)
        if not item:
            raise not_found("Línea no encontrada")
        rev = db.get(PedidoRecepcionRevision, item_id)
        current = {}
        candidates = receipt_candidates(db, item, current=current)
        history = []
        for change in db.exec(select(PedidoRecepcionCambio).where(
                PedidoRecepcionCambio.albaran_item_id == item_id).order_by(PedidoRecepcionCambio.fecha.desc())):
            detail = json.loads(change.detalle)
            history.append(dict(day=change.fecha, kind=detail["tipo"], destinations=detail["despues"],
                                excess=detail["excedente"]))
        fingerprint = receipt_fingerprint(item)
        valid = rev and rev.huella == fingerprint and rev.estado not in {"pendiente", "parcial"}
        return dict(candidates=candidates, fingerprint=fingerprint, version=rev.version if rev else 0,
                    units=item.cantidad_operativa, allocations=current, excess=rev.excedente if valid else 0,
                    reserved=reserved_units(db, item), history=history)


@router.put("/reevaluate/{pid}")
def reevaluate(pid: str):
    with validated():
        return ReceiptAssignmentService().reevaluate(pid)


@router.put("/review/{item_id}")
def assign(item_id: str, body: Split):
    with validated(), Session(engine) as db:
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        item = db.get(AlbaranItem, item_id)
        if not item:
            raise not_found("Línea no encontrada")
        save_receipt_split(db, item, **body.model_dump())
        sync_receipt_pending(db, item.pedido_id)
        db.commit()


class Delivery(Input):
    received_on: date
    corrections: dict[str, float]


@router.put("/delivery/{pid}/{note}")
def receive(pid: str, note: str, body: Delivery):
    with validated():
        return OrderDocumentImportService().confirm_delivery(pid, note, body.received_on, body.corrections)


class Header(Input):
    day: date
    number: str = Field(max_length=100)


@router.put("/header/{pid}")
def header(pid: str, body: Header):
    with validated():
        OrderService().update_order_header(pid, body.day, body.number)


class Incident(Input):
    unidades_afectadas: int = Field(ge=0)
    observaciones: str
    fecha_incidencia: date


@router.post("/incident/{pid}/{item}")
def incident(pid: str, item: str, body: Incident):
    with validated():
        return OrderIncidentService().create_incident(pedido_id=pid, albaran_item_id=item,
                                                     **body.model_dump()).incidencia_id


@router.put("/incident/{uid}")
def edit_incident(uid: str, body: Incident):
    with validated():
        OrderIncidentService().update_incident(uid, **body.model_dump())


class Missing(Input):
    received: float = Field(ge=0)
    observations: str
    incident_date: date


@router.post("/shortage/{pid}/{item}")
def missing(pid: str, item: str, body: Missing):
    with validated():
        return OrderShortageService().create(pedido_id=pid, item_id=item, **body.model_dump())


class Resolution(Input):
    action: Literal["correct", "confirm", "claim", "abono", "reposicion", "error_recuento"]
    reference: str
    replacement: str = ""
    count: float | None = Field(default=None, ge=0)


@router.put("/shortage/{uid}")
def resolve(uid: str, body: Resolution):
    service = OrderShortageService()
    with validated():
        if body.action == "confirm":
            if body.count is None:
                raise bad_request("Revisa el recuento antes de confirmar.")
            service.confirm(uid, expected_received=body.count)
        elif body.action == "correct":
            if body.count is None:
                raise bad_request("Indica el nuevo recuento.")
            service.update_count(uid, body.count, body.reference)
        elif body.action == "claim":
            service.mark_claimed(uid, body.reference)
        else:
            service.resolve(uid, body.action, body.reference, body.replacement)


class InvoiceLine(Input):
    factura_numero: str
    factura_fecha: date
    albaran_numero: str
    articulo_cantidad: float
    articulo_kilos: float
    precio_unitario: float
    total_linea: float


@router.put("/invoice/{uid}")
def edit_invoice(uid: str, body: InvoiceLine):
    with validated():
        OrderDocumentImportService().update_factura_item(uid, body.model_dump())


@router.delete("/{kind}/{uid}", status_code=204)
def remove(kind: Literal["invoice", "note", "incident", "image", "line"], uid: str, pid: str = ""):
    with validated():
        if kind == "incident":
            OrderIncidentService().delete_incident(uid)
        elif kind == "image":
            OrderIncidentService().delete_image(uid)
        elif kind == "line":
            OrderDocumentImportService().delete_albaran_item(uid)
        elif kind == "note":
            OrderDocumentImportService().delete_albaran(pid, uid)
        else:
            OrderDocumentImportService().delete_factura(pid, uid)


@router.get("/image/{image_id}")
def picture(image_id: str):
    with Session(engine) as db:
        image = db.get(PedidoIncidenciaImagen, image_id)
        if not image:
            raise not_found("Imagen no encontrada")
        path = OrderIncidentService().resolve_image_path(image.ruta_relativa)
        return base64.b64encode(path.read_bytes()).decode()


@router.post("/image/{uid}")
async def add_picture(uid: str, file: UploadFile):
    with Session(engine) as db:
        shortage = db.get(PedidoFaltante, uid) is not None
    if file.size is not None and file.size > MAX_IMAGE_BYTES:
        raise bad_request("El archivo supera el límite de 10 MB.")
    allowed = set(ALLOWED_IMAGE_SUFFIXES)
    if shortage:
        allowed.add(".pdf")
    original = (file.filename or "").replace(chr(92), "/").split("/")[-1][:255]
    path = await upload_to_temp_file_path(file, field_name="Adjunto", allowed_suffixes=allowed)
    try:
        with validated():
            service = OrderIncidentService()
            if shortage:
                saved = service.add_attachment(uid, path)
            else:
                saved = service.add_image(uid, path)
            with Session(engine) as db:
                row = db.get(PedidoIncidenciaImagen, saved.imagen_id)
                if row and original:
                    row.nombre_original = original
                    db.commit()
    finally:
        path.unlink(missing_ok=True)


@router.post("/import/cadelsa")
async def cadelsa(file: UploadFile, client: str = Form(), day: date = Form(), confirm: str = Form("")):
    from app.services.cadelsa_order_import_service import CadelsaOrderImportService
    path = await upload_to_temp_file_path(file, field_name="Pedido", allowed_suffixes={".xlsx",".pdf"})
    try:
        with validated():
            service = CadelsaOrderImportService()
            preview = service.preview(path, client)
            if not confirm:
                return preview
            if confirm != preview.source_ref:
                raise ValueError("Documento modificado")
            return service.save(preview, day)
    finally:
        path.unlink(missing_ok=True)


def order_number(pid):
    with Session(engine) as db:
        order = db.get(Pedido, pid)
        if not order:
            raise not_found("Pedido no encontrado")
        return order.pedido_numero


@router.get("/mail/{pid}")
def preview_mail(pid: str):
    return OrderExportService().build_order_mail_preview(
        pid, order_number(pid), OrdersMailSettingsService().load()["destino_email"])


class Mail(Input):
    to_email: str = Field(min_length=3)
    subject: str
    body: str
    direct: bool


@router.put("/mail/{pid}")
def mail(pid: str, body: Mail):
    with validated():
        flow = OrderMailFlowService()
        prep = flow.prepare_mail(pedido_id=pid, pedido_numero=order_number(pid), destino_email=body.to_email)
        if prep.status != "prepared":
            raise ValueError(prep.message)
        import pythoncom
        pythoncom.CoInitialize()
        try:
            result = flow.send_prepared_mail(prep, body.model_dump(), send_direct=body.direct)
        finally:
            pythoncom.CoUninitialize()
        if result.status == "error":
            raise ValueError(result.message)
        return result.status


@router.put("/output/{pid}/{kind}")
def output(pid: str, kind: Literal["excel", "print"]):
    with validated():
        service = OrderExportService()
        book, name = service.build_order_workbook(pid)
        if kind == "excel":
            dest = service.save_order_excel_history(pid, book, name)
            service.mark_order_exported(pid)
            return str(dest)
        with tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False) as tmp:
            book.save(tmp)
        os.startfile(tmp.name, "print")
        return "Impresión solicitada"


@router.post("/import/preview/{kind}")
async def preview_pdf(kind: Literal["invoice", "note"], file: UploadFile):
    from app.services.order_document_parser import OrderDocumentParser
    path = await upload_to_temp_file_path(file, field_name="Documento", allowed_suffixes={".pdf"})
    try:
        with validated():
            if kind == "invoice":
                return OrderDocumentParser.parse_facturas_pdf(path)
            return OrderDocumentParser.parse_albaran_pdf(path)
    finally:
        path.unlink(missing_ok=True)


@router.put("/mapping/{item_id}")
def refresh_mapping(item_id: str):
    with validated():
        service = OrderDocumentImportService()
        if not service.is_albaran_item_pending(item_id):
            raise bad_request("La línea ya está vinculada o no existe.")
        service.refresh_albaran_item_mapping(item_id)


class PendingChange(Input):
    quantity: float = Field(gt=0, le=1_000_000)
    expected: float = Field(gt=0)


def _change_pending(pid: str, article: str, expected: float, quantity: float):
    with validated():
        rows, _ = OrderQueryService().list_pendientes_acumulados(pid)
        row = next((r for r, _ in rows if r.pedido_id == pid and r.articulo_id == article), None)
        if not row or row.cantidad_pendiente != expected:
            raise bad_request("El pendiente ha cambiado. Actualiza el pedido antes de continuar.")
        OrderService().set_order_article_quantity(pid, article, row.cantidad_recibida + quantity)


@router.put("/pending/{pid}/{article}")
def update_pending(pid: str, article: str, body: PendingChange):
    _change_pending(pid, article, body.expected, body.quantity)


@router.delete("/pending/{pid}/{article}")
def delete_pending(pid: str, article: str, expected: float):
    _change_pending(pid, article, expected, 0)


def _delivery(pid, path, confirm, accept):
    service = OrderDocumentImportService()
    # Own the transaction even when the legacy reimport service commits internally.
    with validated(), engine.begin() as connection, Session(bind=connection) as db:
        if confirm and connection.dialect.name == "sqlite":
            connection.exec_driver_sql("BEGIN IMMEDIATE")
        try:
            plan, doc = delivery_preview(db, pid, path, service)
        except (ValueError, RuntimeError):
            raise
        except Exception as exc:
            raise ValueError("No se pudo leer el albarán. Revisa el formato del archivo.") from exc
        if not confirm:
            return plan
        if confirm != plan["token"]:
            raise ValueError("El documento o el pedido ha cambiado. Vuelve a cargar la vista previa.")
        if not accept and (plan["warnings"] or any(r["state"] != "ok" for r in plan["lines"])):
            raise ValueError("Confirma los avisos antes de importar.")
        result = service.import_albaran(pid, doc.header, doc.rows, _session=db)
        if result.errors:
            raise ValueError(" · ".join(result.errors))
        db.flush()
        return dict(number=plan["number"], already=result.already_imported, imported=result.imported)


@router.post("/import/delivery/{pid}")
async def import_delivery(pid: str, file: UploadFile, confirm: str = Form(""), accept: bool = Form(False)):
    path = await upload_to_temp_file_path(file, field_name="Albarán",
                                          allowed_suffixes={".pdf", ".csv", ".json", ".xlsx", ".xlsm"})
    try:
        return await run_in_threadpool(_delivery, pid, path, confirm, accept)
    finally:
        path.unlink(missing_ok=True)


@router.post("/import/invoice/{pid}")
async def import_invoice(pid: str, file: UploadFile, confirm: str = Form(""), accept: bool = Form(False)):
    path = await upload_to_temp_file_path(file, field_name="Factura",
                                          allowed_suffixes={".pdf", ".csv", ".json", ".xlsx", ".xlsm"})
    try:
        with validated():
            return await run_in_threadpool(invoice_import, engine, pid, path, confirm, accept)
    finally:
        path.unlink(missing_ok=True)


class BillHeader(Input):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    factura_numero: str = Field(min_length=1, max_length=100)
    factura_fecha: date
    factura_referencia: str = Field(max_length=255)
    albaran_numero: str = Field(min_length=1, max_length=100)


class BillRow(Input):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)
    item_id: str
    articulo_codigo: str = Field(min_length=1, max_length=100)
    articulo_descripcion: str = Field(min_length=1, max_length=255)
    articulo_lote: str = Field(max_length=100)
    articulo_caducidad: date | None
    articulo_cantidad: float = Field(gt=0, le=1000000)
    articulo_envase: float = Field(ge=0, le=1000000)
    articulo_kilos: float = Field(gt=0, le=10000000)
    precio_unitario: float = Field(ge=0, le=1000000)
    dto_pct: float = Field(ge=0, le=100)
    iva_pct: float = Field(ge=0, le=100)


class BillChange(Input):
    version: str
    confirm: str = ""
    line: BillRow | None = None
    header: BillHeader | None = None


@router.get("/billing/{fid}")
def billing(fid: str):
    with validated():
        return invoice_view(engine, fid)


@router.put("/billing/{fid}")
def recalculate_bill(fid: str, change: BillChange):
    with validated():
        return invoice_view(engine, fid, change)

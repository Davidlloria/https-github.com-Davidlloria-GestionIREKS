"""Preparación y entrega de la misma copia de Excel a Outlook."""
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
import os
import secrets
from threading import Lock
from time import monotonic

from fastapi import APIRouter, Request
from openpyxl import load_workbook
from pydantic import BaseModel, Field

from sqlmodel import Session
from app.core.database import engine
from app.models import Pedido
from app.api.errors import bad_request
from app.api.routers.order_excel import history_lock
from app.services.order_mail_flow_service import OrderMailFlowResult, OrderMailFlowService
from app.services.orders_mail_settings_service import OrdersMailSettingsService

router = APIRouter(prefix="/outlook")
_lock = Lock()


@dataclass
class Draft:
    actor: str
    prepared: OrderMailFlowResult
    digest: bytes
    expires: float


_pending: dict[str, Draft] = {}


@router.put("/prepare/{pid}")
def prepare(pid: str, request: Request):

    address = str(OrdersMailSettingsService().load().get("destino_email") or "").strip()
    if not address:
        raise bad_request("Configura el destinatario en Configuración > API > Pedidos por Outlook.")
    with Session(engine) as db:
        order = db.get(Pedido, pid)
        if not order:
            raise bad_request("Pedido no encontrado.")
    with history_lock:
        prep = OrderMailFlowService().prepare_mail(
            pedido_id=pid, pedido_numero=order.pedido_numero, destino_email=address)
    path = prep.attachment_path
    if prep.status != "prepared" or not path:
        raise bad_request(prep.message or "No se pudo preparar el adjunto.")
    try:
        data = path.read_bytes()
        book = load_workbook(BytesIO(data), read_only=True, data_only=False)
        try:
            sheet = book["PEDIDO"]
            lines = [list(row) for row in sheet.iter_rows(min_row=10, max_col=5, values_only=True)
                     if isinstance(row[3], (int, float))]
            day = sheet["D6"].value.date()
            client = sheet["D5"].value
        finally:
            book.close()
    except Exception as exc:
        raise bad_request("No se pudo leer el Excel del histórico.") from exc
    if not lines:
        raise bad_request("El pedido no contiene artículos para enviar.")
    token = secrets.token_urlsafe()
    with _lock:
        for old in list(_pending):
            if _pending[old].expires < monotonic():
                del _pending[old]
        if len(_pending) >= 100:
            del _pending[next(iter(_pending))]
        _pending[token] = Draft(request.state.actor, prep, sha256(data).digest(), monotonic() + 1800)
    return {**prep.preview, "file": path.name, "token": token, "lines": lines,
            "client": client, "day": day, "week": day.isocalendar().week}


def checked(token, request, consume=False):
    with _lock:
        draft = _pending.get(token)
        if not draft or draft.actor != request.state.actor or draft.expires < monotonic():
            raise bad_request("Adjunto caducado o ya utilizado. Comprueba Outlook antes de volver a preparar el pedido.")
        path = draft.prepared.attachment_path
        try:
            valid = (path and not path.is_symlink() and path.suffix.lower() == ".xlsx"
                     and sha256(path.read_bytes()).digest() == draft.digest)
        except OSError:
            valid = False
        if not valid:
            raise bad_request("El Excel ha cambiado o no está disponible. Cierra esta ventana y vuelve a preparar el pedido.")
        if consume:
            del _pending[token]
        return draft.prepared


@router.put("/open/{token}")
def open_attachment(token: str, request: Request):
    prep = checked(token, request)
    try:
        os.startfile(str(prep.attachment_path))
    except OSError as exc:
        raise bad_request("No se pudo abrir el adjunto en Excel.") from exc
    return True


class Message(BaseModel):
    to_email: str = Field(min_length=3)
    subject: str
    body: str
    direct: bool
    confirmed: bool = False


@router.put("/send/{token}")
def send(token: str, body: Message, request: Request):
    if body.direct and not body.confirmed:
        raise bad_request("Confirma el envío directo.")
    if not body.to_email.strip() or not body.subject.strip() or not body.body.strip():
        raise bad_request("Completa destinatario, asunto y mensaje.")
    prep = checked(token, request, consume=True)
    try:
        import pythoncom
        pythoncom.CoInitialize()
        try:
            result = OrderMailFlowService().send_prepared_mail(
                prep, body.model_dump(include={"to_email", "subject", "body"}), send_direct=body.direct)
        finally:
            pythoncom.CoUninitialize()
    except Exception as exc:
        raise bad_request("No se pudo completar la operación. Comprueba Outlook antes de reintentar.") from exc
    if result.status not in {"sent", "drafted"}:
        raise bad_request("Comprueba Outlook antes de reintentar. " + result.message)
    return result.status

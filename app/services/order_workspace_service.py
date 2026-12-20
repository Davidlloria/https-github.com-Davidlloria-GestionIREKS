"""Database operations shared by the desktop order workspace and Outlook."""
import json

from sqlmodel import Session, select

from app.core.database import engine
from app.models import (
    AlbaranItem, Pedido, PedidoFaltante, PedidoIncidenciaImagen,
    PedidoRecepcionCambio, PedidoRecepcionRevision,
)
from app.services.order_delivery_preview import delivery_preview
from app.services.order_document_import_service import OrderDocumentImportService
from app.services.order_invoice_edit import invoice_view
from app.services.order_invoice_preview import invoice_import
from app.services.order_receipt_assignment_service import (
    reserved_units, receipt_candidates, receipt_fingerprint, save_receipt_split, sync_receipt_pending,
)


def review(item_id: str):
    with Session(engine) as db:
        item = db.get(AlbaranItem, item_id)
        if not item:
            return None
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


def assign(item_id: str, changes: dict) -> bool:
    with Session(engine) as db:
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        item = db.get(AlbaranItem, item_id)
        if not item:
            return False
        save_receipt_split(db, item, **changes)
        sync_receipt_pending(db, item.pedido_id)
        db.commit()
        return True


def image_path(image_id: str) -> str | None:
    with Session(engine) as db:
        image = db.get(PedidoIncidenciaImagen, image_id)
        return image.ruta_relativa if image else None


def is_shortage(uid: str) -> bool:
    with Session(engine) as db:
        return db.get(PedidoFaltante, uid) is not None


def set_image_name(image_id: str, original: str) -> None:
    with Session(engine) as db:
        row = db.get(PedidoIncidenciaImagen, image_id)
        if row and original:
            row.nombre_original = original
            db.commit()


def order_number(pid):
    with Session(engine) as db:
        order = db.get(Pedido, pid)
        if not order:
            return None
        return order.pedido_numero


def import_delivery(pid, path, confirm, accept):
    service = OrderDocumentImportService()
    # Own the transaction even when the legacy reimport service commits internally.
    with engine.begin() as connection, Session(bind=connection) as db:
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


def import_invoice(pid, path, confirm, accept):
    return invoice_import(engine, pid, path, confirm, accept)


def billing(fid, change=None):
    return invoice_view(engine, fid, change)

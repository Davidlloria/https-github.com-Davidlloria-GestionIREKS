from __future__ import annotations

from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated

from fastapi import Form, HTTPException, UploadFile
from pydantic import BaseModel

from app.api.routers.access import principal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.exc import IntegrityError

from app.api.deps import get_contact_service
from app.api.errors import bad_request, conflict, integrity_is_foreign_key, not_found
from app.api.pagination import DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, MAX_PAGE_OFFSET
from app.schemas.contacts import (
    ContactCompanyOption,
    ContactCreate,
    ContactDetail,
    ContactListResponse,
    ContactUpdate,
)
from app.services.contact_service import ContactPayloadError, ContactService


router = APIRouter(prefix="/contacts", tags=["contacts"])


@router.get("", response_model=ContactListResponse)
def list_contacts(
    q: Annotated[str, Query(max_length=120)] = "",
    cliente_id: Annotated[str, Query(max_length=64)] = "",
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_LIMIT)] = DEFAULT_PAGE_LIMIT,
    offset: Annotated[int, Query(ge=0, le=MAX_PAGE_OFFSET)] = 0,
    service: ContactService = Depends(get_contact_service),
) -> ContactListResponse:
    return service.list_payload(q, company_id=cliente_id, limit=limit, offset=offset)


@router.get("/companies", response_model=list[ContactCompanyOption])
def list_contact_companies(
    service: ContactService = Depends(get_contact_service),
) -> list[ContactCompanyOption]:
    return service.company_options_payload()


class ContactCourse(BaseModel):
    date: date
    name: str
    confirmed: bool


class ContactImportResult(BaseModel):
    imported: int
    errors: list[str]


@router.get("/{contact_id}/courses")
def contact_courses(contact_id: str, service: ContactService = Depends(get_contact_service),
                    account=Depends(principal)) -> list[ContactCourse]:
    if not account["rights"][2] & 1:
        raise HTTPException(403, "Sin permiso de consulta de cursos")
    return [ContactCourse(**item) for item in service.courses_for_contact(contact_id)]


@router.post("/import/file")
def import_contacts(file: UploadFile, confirmed: bool = Form(False),
                    service: ContactService = Depends(get_contact_service),
                    account=Depends(principal)) -> ContactImportResult:
    if not account["rights"][7] & 1:
        raise HTTPException(403, "Sin acceso a Configuración")
    if not confirmed:
        raise bad_request("Confirma la importación y la creación de empresas provisionales.")
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in {".csv", ".xlsx", ".xlsm"}:
        raise bad_request("Selecciona Excel o CSV.")
    limit = 10 * 1024 * 1024
    content = file.file.read(limit + 1)
    if not content or len(content) > limit:
        raise bad_request("Archivo vacío o superior a 10 MB.")
    with TemporaryDirectory() as directory:
        path = Path(directory) / ("contactos" + suffix)
        path.write_bytes(content)
        try:
            imported, errors = service.import_file(path)
        except Exception as exc:
            raise bad_request("No se pudo leer el archivo de contactos.") from exc
        return ContactImportResult(imported=imported, errors=errors)


@router.get("/{contact_id}", response_model=ContactDetail)
def get_contact(
    contact_id: str,
    service: ContactService = Depends(get_contact_service),
) -> ContactDetail:
    payload = service.detail_payload(contact_id)
    if payload is None:
        raise not_found("Contacto no encontrado.")
    return payload


@router.post("", response_model=ContactDetail, status_code=status.HTTP_201_CREATED)
def create_contact(
    payload: ContactCreate,
    service: ContactService = Depends(get_contact_service),
) -> ContactDetail:
    try:
        return service.create_from_payload(payload)
    except ContactPayloadError as exc:
        raise bad_request(exc) from exc
    except IntegrityError as exc:
        if integrity_is_foreign_key(exc):
            raise bad_request("El cliente indicado no existe o no es valido.") from exc
        raise conflict("No se puede crear el contacto porque ya existe o entra en conflicto con datos unicos.") from exc
    except ValueError as exc:
        raise bad_request(exc) from exc


@router.patch("/{contact_id}", response_model=ContactDetail)
def update_contact(
    contact_id: str,
    payload: ContactUpdate,
    service: ContactService = Depends(get_contact_service),
) -> ContactDetail:
    try:
        return service.update_from_payload(contact_id, payload)
    except ContactPayloadError as exc:
        raise bad_request(exc) from exc
    except IntegrityError as exc:
        if integrity_is_foreign_key(exc):
            raise bad_request("El cliente indicado no existe o no es valido.") from exc
        raise conflict("No se puede actualizar el contacto porque entra en conflicto con datos unicos.") from exc
    except ValueError as exc:
        raise not_found(exc) from exc


@router.delete("/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_contact(
    contact_id: str,
    service: ContactService = Depends(get_contact_service),
) -> Response:
    blockers = service.delete_blockers(contact_id)
    if blockers:
        raise conflict(f"No se puede eliminar el contacto porque tiene dependencias: {', '.join(blockers)}.")
    try:
        deleted = service.delete(contact_id)
    except IntegrityError as exc:
        raise conflict("No se puede eliminar el contacto porque tiene dependencias.") from exc
    if not deleted:
        raise not_found("Contacto no encontrado.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)

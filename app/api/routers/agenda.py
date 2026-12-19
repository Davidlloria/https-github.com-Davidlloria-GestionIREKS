"""Explicit activity writes using the same service as the desktop agenda."""
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.api.deps import get_customer_service
from app.services.customer_service import CustomerService

router = APIRouter(prefix="/agenda", tags=["agenda"])


ActivityType = Literal["visita_prevista", "visita_realizada", "llamada", "seguimiento",
                  "desarrollo_futuro", "incidencia", "nota"]


class ActivityFields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    cliente_id: str = Field(min_length=1, max_length=36)
    fecha_actividad: date
    estado: Literal["pendiente", "hecho", "aplazado", "cancelado"]
    prioridad: Literal["alta", "media", "normal", "baja"]
    responsable: str = Field(max_length=255)
    resumen: str = Field(max_length=255)
    detalle: str
    fecha_seguimiento: date | None

    @model_validator(mode="after")
    def require_content(self):
        if not self.resumen and not self.detalle:
            raise ValueError("Indica el resumen o el detalle de la actividad.")
        return self


class ActivityInput(ActivityFields):
    tipo: ActivityType


class ActivityUpdate(ActivityFields):
    tipo: ActivityType | Literal["visita", "demo"]


class ActivityDetail(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    agenda_id: str
    cliente_id: str
    fecha_actividad: date
    tipo: str
    estado: str
    prioridad: str
    responsable: str
    resumen: str
    detalle: str
    fecha_seguimiento: date | None


class CustomerChoice(BaseModel):
    cliente_id: str
    label: str


@router.get("/customers")
def customer_choices(service: CustomerService = Depends(get_customer_service)) -> list[CustomerChoice]:
    choices = []
    for row in service.list(""):
        if not row.activo:
            continue
        name = row.cliente_nombre_comercial or row.cliente_nombre_fiscal or row.cliente_id
        label = f"{row.cliente_codigo} · {name}" if row.cliente_codigo else name
        choices.append(CustomerChoice(cliente_id=row.cliente_id, label=label))
    return choices


@router.get("/activities/{agenda_id}")
def activity(agenda_id: str, service: CustomerService = Depends(get_customer_service)) -> ActivityDetail:
    row = service.get_agenda_activity(agenda_id)
    if row is None:
        raise HTTPException(404, "Actividad no encontrada.")
    return ActivityDetail.model_validate(row)


@router.post("/activities", status_code=201)
def create_activity(payload: ActivityInput, service: CustomerService = Depends(get_customer_service)) -> ActivityDetail:
    if not any(row.cliente_id == payload.cliente_id and row.activo for row in service.list("")):
        raise HTTPException(422, "Selecciona un cliente activo.")
    return ActivityDetail.model_validate(service.create_agenda_activity(payload.model_dump()))


@router.put("/activities/{agenda_id}")
def update_activity(agenda_id: str, payload: ActivityUpdate,
                    service: CustomerService = Depends(get_customer_service)) -> ActivityDetail:
    current = activity(agenda_id, service)
    if payload.tipo in {"visita", "demo"} and payload.tipo != current.tipo:
        raise HTTPException(422, "El tipo antiguo solo se puede conservar en su actividad original.")
    if current.cliente_id != payload.cliente_id:
        raise HTTPException(409, "No se puede cambiar el cliente de una actividad existente.")
    try:
        return ActivityDetail.model_validate(service.update_agenda_activity(agenda_id, payload.model_dump()))
    except ValueError as exc:
        raise HTTPException(404, "Actividad no encontrada.") from exc


@router.delete("/activities/{agenda_id}", status_code=204)
def delete_activity(agenda_id: str, service: CustomerService = Depends(get_customer_service)) -> None:
    if not service.delete_agenda_activity(agenda_id):
        raise HTTPException(404, "Actividad no encontrada.")

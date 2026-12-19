from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.pool import StaticPool
from sqlmodel import create_engine

from app.api.deps import get_customer_service
from app.api.main import create_app
from app.models import ClienteAgenda
from app.services.customer_agenda_service import CustomerAgendaService
from app.services.customer_service import CustomerService


@pytest.fixture
def client():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    ClienteAgenda.__table__.create(engine)
    customers = [SimpleNamespace(cliente_id=str(i), cliente_codigo=i, cliente_nombre_comercial="Pan",
                                 activo=i == 1) for i in (1, 2)]
    service = CustomerService()
    service.agenda_service = CustomerAgendaService(engine=engine)
    service.list = lambda term: customers
    app = create_app()
    app.dependency_overrides[get_customer_service] = lambda: service
    with TestClient(app) as http:
        yield http
    engine.dispose()


DATA = dict(cliente_id="1", fecha_actividad="2026-12-19", tipo="seguimiento", estado="pendiente",
            prioridad="normal", resumen="", detalle=" Visita ", responsable="A", fecha_seguimiento="2026-12-20")


def test_agenda_crud(client):
    assert client.get("/agenda/customers").json() == [{"cliente_id": "1", "label": "1 · Pan"}]
    result = client.post("/agenda/activities", json=DATA)
    assert result.status_code == 201
    url = "/agenda/activities/" + result.json()["agenda_id"]
    assert client.get(url).json()["detalle"] == "Visita"
    assert client.put(url, json={**DATA, "cliente_id": "2"}).status_code == 409
    update = {**DATA, "estado": "hecho", "tipo": "llamada", "prioridad": "alta",
              "fecha_seguimiento": None, "resumen": "Hecho", "detalle": ""}
    assert client.put(url, json=update).status_code == 200
    assert client.get(url).json() == {**update, "agenda_id": result.json()["agenda_id"]}
    assert client.delete(url).status_code == 204
    assert client.get(url).status_code == client.put(url, json=DATA).status_code == client.delete(url).status_code == 404


@pytest.mark.parametrize("changes", [
    {"cliente_id": "2"}, {"cliente_id": "missing"}, {"detalle": " "}, {"fecha_actividad": "2026-02-30"},
    {"tipo": "otro"}, {"estado": "otro"}, {"prioridad": "otra"}, {"fecha_seguimiento": "error"},
])
def test_invalid_activity(client, changes):
    assert client.post("/agenda/activities", json={**DATA, **changes}).status_code == 422


@pytest.mark.parametrize("kind", ["visita", "demo"])
def test_legacy_types_can_only_be_preserved(client, kind):
    legacy = {**DATA, "tipo": kind}
    assert client.post("/agenda/activities", json=legacy).status_code == 422
    service = client.app.dependency_overrides[get_customer_service]()
    row = service.create_agenda_activity(legacy)
    url = "/agenda/activities/" + row.agenda_id
    assert client.put(url, json={**legacy, "estado": "hecho"}).json()["tipo"] == kind
    assert client.put(url, json=DATA).status_code == 200
    assert client.put(url, json=legacy).status_code == 422

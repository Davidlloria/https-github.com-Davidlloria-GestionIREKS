from pathlib import Path

import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlmodel import SQLModel, Session, create_engine

from app.api.main import create_app, access
from app.api.routers import order_excel
from app.models import Cliente, IngredienteIreks
from app.services import (warehouse_catalog_service, warehouse_inventory_service,
                          warehouse_movement_service, monthly_orders_service, inventory_review_service)
from app.services.api_settings_service import ApiSettingsService

BASE = "/warehouse/workspace/"
SCOPE = "?scope=W"
MOVE = dict(mode="in", articulo_id="A", fecha_pedido="2026-03-20", cantidad=5,
            articulo_lote="C", articulo_caducidad="2027-01-01", motivo="Alta", usuario="Operador")


@pytest.fixture
def client(tmp_path, monkeypatch):
    db = create_engine(f"sqlite:///{tmp_path / 'test.db'}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(db)
    for module in (warehouse_catalog_service, warehouse_inventory_service,
                   warehouse_movement_service, monthly_orders_service, inventory_review_service):
        monkeypatch.setattr(module, "engine", db)
    settings = {}
    monkeypatch.setattr(ApiSettingsService, "load_raw", lambda self: settings)
    monkeypatch.setattr(ApiSettingsService, "save_raw", lambda self, value: settings.update(value))
    monkeypatch.setattr(order_excel, "choose_folder", lambda *a: str(tmp_path))
    monkeypatch.setattr(order_excel, "last_folder", lambda *a: "")
    with Session(db) as session:
        session.add_all([Cliente(cliente_id="W", cliente_tipo="distribuidor", cliente_nombre_comercial="IGSA"),
                         IngredienteIreks(articulo_id="A", almacen_id="W", articulo_envase_peso_total=2)])
        session.commit()

    def actor(request: Request):
        request.state.actor = 1

    api = create_app()
    api.dependency_overrides[access.authorize] = actor
    yield TestClient(api)
    db.dispose()


def test_manual(client):
    assert client.get(BASE+"locations").json() == [{"id": "W", "name": "IGSA"}]
    url = BASE+"manual"
    assert client.post(url+"?scope=", json=MOVE).status_code == 400
    assert client.post(url+SCOPE, json=MOVE).is_success
    ledger = BASE+"ledger"+SCOPE
    row = client.get(ledger).json()["stock"][0]
    edit = url+"/"+str(row["id"])+SCOPE
    assert client.patch(edit, json=dict(MOVE, cantidad=4)).is_success
    assert client.post(url+SCOPE, json=dict(MOVE, mode="out")).status_code == 400
    assert client.get(ledger).json()["stock"][0]["units"] == 4
    assert client.delete(edit).is_success
    assert client.delete(edit).status_code == 400
    assert not client.get(ledger).json()["stock"]
    assert client.get(BASE+"monthly"+SCOPE).is_success


def test_count(client, tmp_path):
    assert client.post(BASE+"manual"+SCOPE, json=MOVE).is_success
    path = Path(client.post(BASE+"excel"+SCOPE).json())
    assert path.parent == tmp_path
    book = load_workbook(path)
    book.active["G2"] = 0
    book.save(path)
    rows = client.post(BASE+"read"+SCOPE, files={"file": ("input.xlsx", path.read_bytes())}).json()
    assert rows[0]["count"] == 0
    payload = dict(rows=[dict(rows[0], expected=5)], counter="Uno", approver="Dos")
    assert client.post(BASE+"prepare"+SCOPE, json=payload).is_success
    url = BASE+"adjustments"+SCOPE
    assert client.post(url, json=dict(payload, approver="")).status_code == 400
    assert client.post(url, json=payload).is_success
    assert client.post(url, json=payload).status_code == 400
    selected = client.get(BASE+"history"+SCOPE).json()[0]["inventario_id"]
    tail = SCOPE+"&selected="+selected
    assert client.get(BASE+"history"+tail).json()[0]["lote"] == "C"
    selected_book = load_workbook(client.post(BASE+"excel"+tail).json())
    assert selected_book["Inventarios"]["C2"].value == "W"
    assert selected_book["Detalle"]["I2"].value == -5
    assert client.post(BASE+"manual"+SCOPE, json=dict(MOVE, articulo_lote="D")).is_success
    payload["rows"][0]["lot"] = "D"
    assert client.post(url, json=payload).is_success
    export = BASE+"excel"+SCOPE+"&history=true&filename=Recuento"
    result = client.post(export)
    assert Path(result.json()) == tmp_path / "Recuento.xlsx"
    full = load_workbook(result.json())
    assert full["Inventarios"].max_row == full["Detalle"].max_row == 3
    assert client.post(export).status_code == 400
    assert client.post(BASE+"excel"+SCOPE+"&filename=../fuera").status_code == 400


def test_settings_and_lot_change(client):
    assert client.put(BASE+"minimum", json={"units": 0}).is_success
    url = BASE+"manual"
    assert client.post(url+SCOPE, json=MOVE).is_success
    outgoing = dict(MOVE, mode="out", cantidad=2)
    assert client.post(url+SCOPE, json=outgoing).is_success
    ledger = client.get(BASE+"ledger"+SCOPE).json()
    assert ledger["minimum"] == 0
    row = next(x for x in ledger["moves"] if x["units"] < 0)
    assert client.patch(url+"/"+str(row["id"])+SCOPE, json=dict(outgoing, articulo_lote="D")).status_code == 400


def test_permissions(client):
    client.app.dependency_overrides.clear()
    assert client.get(BASE+"ledger").status_code == 401
    client.app.dependency_overrides[access.principal] = lambda: dict(id=1, rights=[1]*8)
    assert client.get(BASE+"locations").is_success
    assert client.post(BASE+"manual"+SCOPE, json=MOVE).status_code == 403

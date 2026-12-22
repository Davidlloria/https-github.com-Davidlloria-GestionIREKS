import pytest
from fastapi.testclient import TestClient
from sqlmodel import SQLModel, create_engine
from app.api.main import create_app
from app.api.routers import access
from app.services import ingredient_ireks_service, warehouse_catalog_service, warehouse_reference_service

base = "/ingredients/products/"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'products.db'}", connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    for module in (ingredient_ireks_service, warehouse_catalog_service, warehouse_reference_service):
        monkeypatch.setattr(module, "engine", engine)
    app = create_app()
    app.dependency_overrides[access.principal] = lambda: {"id": -1, "rights": [15]*8}
    with TestClient(app) as c:
        yield c
    engine.dispose()


def test_catalog(client):
    path = base + "catalog/envase"
    assert client.post(path, json={"name": "Saco"}).is_success
    data = client.get("/ingredients/ireks").json()
    key = data["catalogs"]["envases"][0]["id"]
    assert client.put(path + "/" + key, json={"name": "Bolsa"}).is_success
    assert client.delete(path + "/" + key).is_success
    assert client.post(base + "catalog/familia", json={"name": "Test"}).status_code == 400


def test_product(client):
    path = "/ingredients/ireks"
    result = client.post(path, json={"articulo_referencia":"ABC","articulo_descripcion":"Prueba"})
    assert result.is_success, result.text
    product = result.json()
    aid = product["articulo_id"]
    assert aid
    assert client.patch(path + "/" + str(product["id"]), json={"articulo_envase_peso": 5}).is_success
    assert client.put(base+"nutrition", json={"articulo_id": aid, "sal_g": -1}).status_code == 400
    assert client.put(base+"nutrition", json={"articulo_id": aid, "sal_g": 1.2}).is_success
    assert client.get(path+"/"+aid+"/nutrition").json()["sal_g"] == 1.2
    assert client.get(base+"activity/99999/stock").status_code == 404
    assert client.get(base+"references").is_success


def test_contract(client):
    paths = client.app.openapi()["paths"]
    assert base + "activity/{row_id}/{section}" in paths
    assert base + "references/{aid}/{distributor}" not in paths
    assert {"get", "put"} <= paths[base+"references"].keys()
    assert client.post(base+"import/referencias", files={"file": ("x.csv", b"test")}).status_code == 422
    client.app.dependency_overrides[access.principal] = lambda: {"id": -1, "rights": [1]*8}
    assert client.put(base+"nutrition", json={"articulo_id":"test"}).status_code == 403


def test_order_history(client, monkeypatch):
    from sqlmodel import Session
    from app.services import order_query_service, product_workspace_service
    from app.models import Albaran, Distribuidor, Pedido, PedidoItem

    engine = ingredient_ireks_service.engine
    for module in (order_query_service, product_workspace_service):
        monkeypatch.setattr(module, "engine", engine)
    p = client.post("/ingredients/ireks", json={"articulo_referencia":"ABC","articulo_descripcion":"Test"}).json()
    with Session(engine) as db:
        db.add(Distribuidor(distribuidor_id="i", distribuidor_codigo=1, distribuidor_nombre_comercial="IGSA"))
        db.add(Pedido(pedido_id="a", almacen_id="i", pedido_numero="123"))
        db.add(Pedido(pedido_id="b", almacen_id="c", pedido_numero="99", pedido_ref="CADELSA-PDF:1"))
        for order, qty in [("a", 2), ("a", 3), ("b", 7)]:
            db.add(PedidoItem(pedido_id=order, articulo_id=p["articulo_id"], articulo_cantidad=qty))
        db.add(PedidoItem(pedido_id="a", articulo_id="other", articulo_cantidad=9))
        for number in ("AB", "AA"):
            db.add(Albaran(pedido_id="a", albaran_numero=number))
        db.commit()
    path = base+"order-history/"
    assert path+"{row_id}" in client.app.openapi()["paths"]
    assert client.get(path+"99999").status_code == 404
    rows = client.get(path+str(p["id"])).json()["orders"]
    assert len(rows) == 2
    a, b = sorted(rows, key=lambda r: r["warehouse"], reverse=True)
    assert (a["units"], a["notes"], a["number"]) == (5, "AA, AB", "123")
    assert (b["units"], b["number"]) == (7, "")

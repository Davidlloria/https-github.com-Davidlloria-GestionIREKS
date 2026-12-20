from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine, select

from app.api.main import create_app
from app.services import order_workspace_service as workspace
from app.api.routers import access
from app.models import (Albaran, AlbaranItem, Factura, FacturaItem, IngredienteIreks, Pedido,
                        TarifaPrecioIreks, AlmacenMovimiento)

URL = "/orders/desk/billing/f"
ROW = dict(item_id="l", articulo_codigo="A", articulo_descripcion="Mix", articulo_cantidad=2,
           articulo_envase=25, articulo_kilos=50, precio_unitario=3.2, dto_pct=10, iva_pct=7,
           articulo_lote="abc", articulo_caducidad=None)
HEADER = dict(factura_numero="22", factura_fecha="2026-12-02", factura_referencia="X", albaran_numero="77")


@pytest.fixture
def desk(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(workspace, "engine", engine)
    with Session(engine) as db:
        db.add(Pedido(pedido_id="p", almacen_id="x", pedido_factura_numero="22"))
        db.add(IngredienteIreks(articulo_id="a", articulo_referencia_corta="A", articulo_envase_peso_total=25))
        db.add(TarifaPrecioIreks(articulo_id="a", tarifa_ano=2025, precio_fabricante=75))
        db.add(Albaran(albaran_id="n", pedido_id="p", albaran_numero="77"))
        db.add(AlbaranItem(albaran_id="n", pedido_id="p", articulo_id="a", articulo_cantidad=2, articulo_lote="abc"))
        db.add(Factura(factura_id="f", pedido_id="p", almacen_id="x", total_factura=154.08,
                       **dict(HEADER, factura_fecha=date(2026,12,2))))
        db.add(FacturaItem(factura_id="f", pedido_id="p", articulo_id="a", total_linea=144, **ROW))
        db.commit()
    app = create_app()
    client = TestClient(app)
    assert client.get(URL).status_code == 401
    app.dependency_overrides[access.principal] = lambda: {"id": -1, "rights": [15]*8}
    return client, engine


def test_price_and_snapshot(desk):
    client, engine = desk
    orig = client.get(URL).json()
    assert not orig["warnings"]
    assert orig["lines"][0]["rate"] == 3 and orig["lines"][0]["year"] == 2025
    data = dict(version=orig["version"], line=dict(ROW, precio_unitario=3))
    draft = client.put(URL, json=data).json()
    assert draft["totals"]["total"] == 144.45
    assert client.get(URL).json() == orig
    assert client.put(URL, json=dict(data, confirm="bad")).status_code == 400
    data.update(confirm=draft["token"])
    assert client.put(URL, json=data).status_code == 200
    assert client.put(URL, json=data).status_code == 400
    new = client.get(URL).json()
    assert new["original"] == orig["original"]
    assert new["header"]["importe_neto"] == 135
    assert new["header"]["total_factura"] == 144.45
    head = dict(version=new["version"], header=dict(HEADER, factura_numero="23"))
    head.update(confirm=client.put(URL, json=head).json()["token"])
    assert client.put(URL, json=head).status_code == 200
    assert client.get(URL).json()["original"] == orig["original"]
    with Session(engine) as db:
        assert db.get(Pedido, "p").pedido_factura_numero == "23"
        assert db.get(FacturaItem,"l").factura_numero == "23"
        assert db.exec(select(AlbaranItem)).one().articulo_cantidad == 2
        assert not db.exec(select(AlmacenMovimiento)).all()


def test_invalid_and_receipt_warning(desk):
    client, _ = desk
    version = client.get(URL).json()["version"]
    for field, value in [("articulo_codigo","unknown"), ("dto_pct",101), ("item_id","other")]:
        r = client.put(URL, json=dict(version=version,line={**ROW,field:value}))
        assert r.status_code in (400,422)
    assert client.put(URL, json=dict(version=version,header=dict(HEADER, albaran_numero="other"))).status_code == 400
    plan = client.put(URL,json=dict(version=version,line=dict(ROW,articulo_kilos=60))).json()
    assert plan["warnings"] and plan["totals"]["kg"] == 60
    assert client.get(URL).json()["version"] == version

from datetime import date
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
import json
from openpyxl import Workbook
from app.services import order_document_import_service as imports
from app.models import Factura, FacturaItem
from sqlalchemy.pool import StaticPool
from sqlmodel import SQLModel, Session, create_engine, select

from app.api.main import create_app
from app.services import order_workspace_service as workspace
from app.api.routers import access
from app.models import Albaran, AlbaranItem, AlmacenMovimiento, IngredienteIreks, Pedido, PedidoItem


@pytest.fixture
def desk(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(imports, "engine", engine)
    monkeypatch.setattr(workspace, "engine", engine)
    with Session(engine) as db:
        db.add(Pedido(pedido_id="p", almacen_id="x", pedido_fecha=date(2026, 5, 4)))
        db.add(IngredienteIreks(articulo_id="a", articulo_referencia_corta="D1749044",
                               articulo_envase_peso_total=1, articulo_descripcion="Aroma"))
        db.add(PedidoItem(pedido_id="p", articulo_id="a", articulo_cantidad=24))
        db.commit()
    app = create_app()
    client = TestClient(app)
    assert client.post("/orders/desk/import/invoice/p").status_code == 401
    app.dependency_overrides[access.principal] = lambda: {"id": -1, "rights": [15]*8}

    def post(data, name="doc.json", **fields):
        return client.post("/orders/desk/import/invoice/p",
                           files={"file": (name, data, "application/octet-stream")}, data=fields)
    return engine, post



def row(**values):
    return {**dict(factura_numero="1122", factura_fecha="12/05/26", albaran_numero="777",
                   articulo_codigo="D1749044", articulo_cantidad="24", articulo_kilos="24",
                   articulo_lote="60182876", articulo_caducidad="29/07/28", precio_unitario="2",
                   dto_pct="0", total_linea="48"), **values}


@pytest.mark.parametrize("suffix", ["json", "csv", "xlsx", "xlsm"])
def test_formats(desk, suffix):
    engine, post = desk
    r = row(total_factura="51,36", total_kilos="24", importe_neto="48", iva_pct="7", factura_referencia="REF")
    if suffix == "json":
        data = json.dumps([r]).encode()
    elif suffix == "csv":
        data = (";".join(r) + "\n" + ";".join(r.values())).encode()
    else:
        book = Workbook()
        book.active.append(list(r))
        book.active.append(list(r.values()))
        buf = BytesIO()
        book.save(buf)
        data = buf.getvalue()
    response = post(data, "factura." + suffix)
    assert response.status_code == 200, response.text
    assert response.json()["checks"] == {"777": None}
    preview = response.json()["invoices"][0]
    assert preview["reference"] == "REF"
    assert preview["totals"]["total"]["status"] == "ok"
    assert preview["totals"]["tax"] == 3.36
    with Session(engine) as db:
        assert not db.exec(select(Factura)).all()


def test_confirmation_and_comparison(desk):
    engine, post = desk
    data = json.dumps([row(), row(factura_numero="1123")]).encode()
    token = post(data).json()["token"]
    assert post(data, confirm=token).status_code == 400
    result = post(data, confirm=token, accept=True)
    assert result.json()["imported"] == 2, result.text
    assert post(data, confirm=token, accept=True).status_code == 400
    check = post(data).json()["checks"]["777"][0]
    assert check["issue"] == "" and check["weight"] == 48
    other = json.dumps([row(factura_numero="1124")]).encode()
    preview = post(other).json()
    assert preview["checks"]["777"][0]["issue"]
    assert post(other, confirm=preview["token"]).status_code == 400
    assert post(other, confirm=preview["token"], accept=True).json()["imported"] == 1
    with Session(engine) as db:
        assert len(db.exec(select(Factura)).all()) == 3
        assert len(db.exec(select(Albaran)).all()) == 1
        assert sum(i.articulo_cantidad for i in db.exec(select(AlbaranItem))) == 48
        assert not db.exec(select(AlmacenMovimiento)).all()


def test_invalid(desk):
    engine, post = desk
    for r in [row(total_linea="45"), row(articulo_codigo="X"), row(articulo_lote="")]:
        assert post(json.dumps([r]).encode()).status_code == 400


def test_lot_mismatch_and_stale_preview(desk):
    engine, post = desk
    data = json.dumps([row()]).encode()
    assert post(data, confirm=post(data).json()["token"], accept=True).status_code == 200
    other = json.dumps([row(factura_numero="1123", articulo_lote="B")]).encode()
    plan = post(other).json()
    assert {r["issue"] for r in plan["checks"]["777"]} == {"Solo factura", "Solo albarán"}
    with Session(engine) as db:
        db.exec(select(AlbaranItem)).one().articulo_cantidad = 12
        db.commit()
    assert post(other, confirm=plan["token"], accept=True).status_code == 400
    with Session(engine) as db:
        assert len(db.exec(select(Factura)).all()) == 1


def test_reviewed_totals_and_tax(desk):
    engine, post = desk
    data = json.dumps([row(factura_referencia="IG-1", iva_pct="7,50", total_kilos="24",
                           importe_neto="48", articulo_envase="1")]).encode()
    plan = post(data).json()
    i = plan["invoices"][0]
    assert i["reference"] == "IG-1"
    assert i["lines"][0]["pack"] == 1
    assert i["totals"]["total"] == dict(declared=None, calculated=51.6, status="missing")
    assert i["totals"]["tax"] == 3.6
    assert post(data, confirm=plan["token"], accept=True).status_code == 200
    with Session(engine) as db:
        assert db.exec(select(FacturaItem)).one().iva_pct == 7.5
        bill = db.exec(select(Factura)).one()
        assert (bill.total_kilos, bill.importe_neto, bill.total_factura) == (24, 48, 51.6)


@pytest.mark.parametrize("field,key", [("total_kilos","kg"), ("importe_neto","net"), ("total_factura","total")])
def test_declared_zero_blocks_whole_bundle(desk, field, key):
    engine, post = desk
    data = json.dumps([row(iva_pct=0), row(factura_numero="1123", **{field: 0})]).encode()
    plan = post(data).json()
    assert plan["invoices"][0]["lines"][0]["vat"] == 0
    assert plan["invoices"][0]["totals"][key]["status"] == "missing"
    check = plan["invoices"][1]["totals"][key]
    assert check["status"] == "error" and check["declared"] == 0
    assert post(data, confirm=plan["token"], accept=True).status_code == 400
    with Session(engine) as db:
        assert not db.exec(select(Factura)).all()
        assert not db.exec(select(Albaran)).all()


def test_tax_validation_and_missing_rate(desk):
    _, post = desk
    assert post(json.dumps([row(iva_pct="120")]).encode()).status_code == 400
    data = json.dumps([row(), row(factura_numero="1123", iva_pct="0", total_factura="48")]).encode()
    first, second = post(data).json()["invoices"]
    assert first["lines"][0]["vat"] is None
    assert second["totals"]["total"]["status"] == "ok"

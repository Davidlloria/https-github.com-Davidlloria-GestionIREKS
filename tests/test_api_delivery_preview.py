from datetime import date
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from reportlab.pdfgen.canvas import Canvas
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
    monkeypatch.setattr(workspace, "engine", engine)
    with Session(engine) as db:
        db.add(Pedido(pedido_id="p", almacen_id="x", pedido_fecha=date(2026, 5, 4)))
        db.add(IngredienteIreks(articulo_id="a", articulo_referencia_corta="D1749044",
                               articulo_envase_peso_total=1, articulo_descripcion="Aroma"))
        db.add(PedidoItem(pedido_id="p", articulo_id="a", articulo_cantidad=24))
        db.commit()
    app = create_app()
    client = TestClient(app)
    assert client.post("/orders/desk/import/delivery/p").status_code == 401
    app.dependency_overrides[access.principal] = lambda: {"id": -1, "rights": [15]*8}

    def post(data, **fields):
        return client.post("/orders/desk/import/delivery/p",
                           files={"file": ("nota.pdf", data, "application/pdf")}, data=fields)
    return engine, post


def document(day="12/05/26", quantity="24", unknown=False):
    buf = BytesIO()
    canvas = Canvas(buf)
    lines = ["PACKING LIST", "Numero:", "2026090075", "Fecha:", day, "Fecha pedido:", "04/05/26",
             "Nº Pedido:", "1244", "Cod.Art.", "Descripcion", "Kilos", "Envases", "Fecha entrega:",
             "04/05/26", "D1749044", "AROMA VAINILLA PRIMA", quantity + ",00", quantity,
             "Lote:", "60182876", "Cons.Pref:", "29/07/28", "Carga:"]
    if unknown:
        lines.extend(["22200", "MELLA AMAPOLA", "25,00", "2", "Lote:", "00214395",
                      "Cons.Pref:", "16/09/26", "Carga:"])
    for i, line in enumerate(lines + ["Datos transporte"]):
        canvas.drawString(40, 800 - 16 * i, line)
    canvas.save()
    return buf.getvalue()


def test_preview_and_confirm(desk):
    engine, post = desk
    data = document(unknown=True)
    plan = post(data).json()
    assert [l["state"] for l in plan["lines"]] == ["ok", "unknown"], plan
    assert post(data, confirm=plan["token"]).status_code == 400
    assert post(document(), confirm=plan["token"], accept=True).status_code == 400
    with Session(engine) as db:
        assert not db.exec(select(Albaran)).all()
    result = post(data, confirm=plan["token"], accept=True)
    assert result.json()["imported"] == 2, result.text
    with Session(engine) as db:
        assert db.get(Pedido, "p").pedido_numero == "1244"
        assert all(i.recepcion_fisica_pendiente for i in db.exec(select(AlbaranItem)))
        assert not db.exec(select(AlmacenMovimiento)).all()
    assert post(data, confirm=plan["token"], accept=True).status_code == 400
    assert post(document()).status_code == 400


def test_duplicate_and_dates(desk):
    engine, post = desk
    assert post(document("01/05/26")).status_code == 400
    data = document()
    preview = post(data).json()
    result = post(data, confirm=preview["token"])
    assert result.status_code == 200, (preview, result.text)
    changed = document(quantity="21")
    plan = post(changed).json()
    assert plan["previous"]
    assert post(changed, confirm=plan["token"]).status_code == 400
    assert post(changed, confirm=plan["token"], accept=True).json()["already"]
    with Session(engine) as db:
        item = db.exec(select(AlbaranItem)).one()
        assert item.articulo_cantidad == 21
        item.recepcion_fisica_pendiente = False
        db.add(item)
        db.commit()
    assert post(data).status_code == 400


def test_pending_other_order(desk):
    engine, post = desk
    with Session(engine) as db:
        db.add(Pedido(pedido_id="other", almacen_id="x", pedido_numero="1230", pedido_fecha=date(2026, 4, 22)))
        db.add(PedidoItem(pedido_id="other", articulo_id="a", articulo_cantidad=4))
        db.add(Albaran(pedido_id="other", albaran_numero="123"))
        db.commit()
    line = post(document()).json()["lines"][0]
    assert line["state"] == "split" and line["alternatives"] == [{"order": "1230", "units": 4}]


def test_atomic_rollback(desk, monkeypatch):
    engine, post = desk
    data = document()
    plan = post(data).json()

    def fail(*args, **kwargs):
        raise ValueError("Fallo simulado al recalcular pendientes")

    monkeypatch.setattr(workspace.OrderDocumentImportService, "rebuild_order_pendientes", fail)
    response = post(data, confirm=plan["token"], accept=True)
    assert response.status_code == 400 and "simulado" in response.text
    with Session(engine) as db:
        assert not db.exec(select(AlbaranItem)).all()
        assert not db.exec(select(Albaran)).all()
        assert not db.get(Pedido, "p").pedido_numero

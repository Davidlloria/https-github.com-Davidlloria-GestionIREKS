from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from app.api.main import create_app
from app.services import order_workspace_service as workspace
from app.models import AlbaranItem, IngredienteIreks, Pedido, PedidoItem
from app.services import central_orders


def test_central_orders(monkeypatch):
    db = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SQLModel.metadata.create_all(db)
    monkeypatch.setattr(central_orders, "engine", db)
    today = date.today()
    with Session(db) as session:
        for days, state in [(29, "E"), (30, "M"), (0, "P"), (400, "E"), (-1, "E")]:
            session.add(Pedido(pedido_id=str(days), almacen_id="a", pedido_estado=state,
                               pedido_fecha=today - timedelta(days=days)))
        session.add(IngredienteIreks(articulo_id="a", articulo_envase_peso_total=5))
        for units in [2, 4]:
            session.add(PedidoItem(pedido_id="29", articulo_id="a", articulo_cantidad=units))
        for pending, units in [(True, 3), (False, 2)]:
            session.add(AlbaranItem(pedido_id="29", articulo_id="a", articulo_cantidad=units,
                                     recepcion_fisica_pendiente=pending))
        session.commit()
    client = TestClient(create_app())
    path = "/dashboard/orders?period="
    assert client.get(path + "invalid").status_code == 422
    assert len(client.get(path + "12m").json()["orders"]) == 2
    orders = client.get(path + "30d").json()["orders"]
    assert len(orders) == 1
    assert len(orders[0]["lines"]) == 1
    line = orders[0]["lines"][0]
    assert (line["ordered"], line["documented"], line["pending"], line["received"]) == (30, 25, 15, 10)
    assert central_orders.central_orders("12m", date(2024, 2, 29)).start == date(2023, 3, 1)


def test_order_desk_split(monkeypatch):
    from app.services import order_desk as ledger, order_query_service, order_receipt_assignment_service
    from app.models import Albaran
    db = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SQLModel.metadata.create_all(db)
    for module in (workspace, ledger, order_query_service, order_receipt_assignment_service):
        monkeypatch.setattr(module, "engine", db)
    with Session(db) as session:
        session.add(IngredienteIreks(articulo_id="x", articulo_referencia_corta="123"))
        for pid in ["a", "b"]:
            session.add(Pedido(pedido_id=pid, almacen_id="central", pedido_numero=pid))
            session.add(PedidoItem(pedido_id=pid, articulo_id="x", articulo_cantidad=10))
            session.add(Albaran(pedido_id=pid, albaran_id=pid))
            session.add(AlbaranItem(item_id=pid, pedido_id=pid, albaran_id=pid, articulo_id="x",
                                    articulo_cantidad=6 if pid == "a" else 14))
        session.commit()
    c = TestClient(create_app())
    assert c.get("/orders/desk/data").json()["products"]["x"]["short_code"] == "123"
    url = "/orders/desk/review/b"
    info = c.get(url).json()
    body = dict(version=info["version"], fingerprint=info["fingerprint"],
                allocations={"a":4,"b":10}, excess=0)
    assert c.put(url, json=body | {"allocations":{"a":14}}).status_code == 400
    assert c.put(url, json=body).status_code == 200
    assert c.put(url, json=body).status_code == 400
    saved = c.get(url).json()
    assert saved["allocations"] == {"a": 4, "b": 10}
    assert saved["units"] == 14 and saved["reserved"] == {}
    assert saved["history"][0]["kind"] == "confirmado"
    assert saved["history"][0]["excess"] == 0
    assert c.put("/orders/desk/reevaluate/b").status_code == 200
    assert c.get(url).json() == saved
    data = c.get("/orders/desk/data").json()
    assert isinstance(data["pending"], dict) and data["pending"]
    assert next(x for x in data["receipts"] if x["item_id"] == "b")["split"] == {"a":4,"b":10}


def test_desk_receive_once(monkeypatch):
    from app.services import order_document_import_service as docs
    from app.models import Albaran, AlmacenMovimiento
    from sqlmodel import select
    db = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SQLModel.metadata.create_all(db)
    monkeypatch.setattr(docs, "engine", db)
    with Session(db) as s:
        s.add(IngredienteIreks(articulo_id="x"))
        s.add(Pedido(pedido_id="p", almacen_id="w"))
        s.add(PedidoItem(pedido_id="p", articulo_id="x", articulo_cantidad=10))
        s.add(Albaran(albaran_id="a", pedido_id="p"))
        s.add(AlbaranItem(albaran_id="a", pedido_id="p", articulo_id="x", articulo_cantidad=10,
                          item_id="i", recepcion_fisica_pendiente=True))
        s.commit()
    c = TestClient(create_app())
    url = "/orders/desk/delivery/p/a"
    payload = dict(received_on=date.today().isoformat(), corrections={"i": 8})
    assert c.put(url, json=payload).json() is True
    assert c.put(url, json=payload).json() is False
    with Session(db) as s:
        assert list(s.exec(select(AlmacenMovimiento.cantidad))) == [8]


def test_desk_pending_and_mapping(monkeypatch):
    from app.models import Albaran
    from app.services import order_query_service, order_service, order_document_import_service
    db = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SQLModel.metadata.create_all(db)
    for module in (order_query_service, order_service, order_document_import_service):
        monkeypatch.setattr(module, "engine", db)
    with Session(db) as session:
        session.add(Pedido(pedido_id="p", almacen_id="central", pedido_numero="P"))
        session.add(PedidoItem(item_id="line", pedido_id="p", articulo_id="x", articulo_cantidad=10))
        session.add(Albaran(pedido_id="p", albaran_id="n"))
        session.add(AlbaranItem(item_id="r", pedido_id="p", albaran_id="n", articulo_id="x",
                                articulo_cantidad=6))
        session.commit()
    c = TestClient(create_app())
    assert c.put("/orders/desk/mapping/r").status_code == 400
    url = "/orders/desk/pending/p/x"
    assert c.put(url, json={"quantity": 2.5, "expected": 4}).status_code == 200
    assert c.delete(url + "?expected=4").status_code == 400
    with Session(db) as session:
        assert session.get(PedidoItem, "line").articulo_cantidad == 8.5
    assert c.delete(url + "?expected=2.5").status_code == 200
    with Session(db) as session:
        assert session.get(PedidoItem, "line").articulo_cantidad == 6


def test_incident_attachments(monkeypatch, tmp_path):
    from app.api.routers import order_desk
    from app.services import order_incident_service as incidents
    from app.services.order_shortage_service import OrderShortageService
    db = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    SQLModel.metadata.create_all(db)
    monkeypatch.setattr(workspace, "engine", db)
    monkeypatch.setattr(incidents, "engine", db)
    service = incidents.OrderIncidentService(data_dir=tmp_path)
    monkeypatch.setattr(order_desk, "OrderIncidentService", lambda: service)
    monkeypatch.setattr(order_desk, "OrderShortageService", lambda: OrderShortageService(db_engine=db))
    with Session(db) as session:
        session.add(Pedido(pedido_id="p", almacen_id="central", pedido_numero="P"))
        session.add(AlbaranItem(item_id="r", pedido_id="p", articulo_cantidad=12))
        session.commit()
    c = TestClient(create_app())
    other = c.post("/orders/desk/incident/p/r", json=dict(unidades_afectadas=1,
        observaciones="Envase", fecha_incidencia=date.today().isoformat())).json()
    missing = c.post("/orders/desk/shortage/p/r", json=dict(received=10,
        observations="Recuento", incident_date=date.today().isoformat())).json()
    url = "/orders/desk/image/"
    pdf = {"file": ("acta.pdf", b"%PDF-1.4")}
    assert c.post(url + other, files=pdf).status_code == 400
    assert c.post(url + missing, files=pdf).status_code == 200
    assert c.post(url + other, files={"file": ("foto.webp", b"RIFF1234WEBP")}).status_code == 200
    assert c.post(url + other, files={"file": ("foto.png", b"x" * (incidents.MAX_IMAGE_BYTES + 1))}).status_code == 400
    assert len(service.list_images(other)) == len(service.list_images(missing)) == 1
    assert c.get(url + service.list_images(missing)[0].imagen_id).json().startswith("JVBER")


def test_order_keyboard_fixed_target(monkeypatch):
    import os

    calls = []
    monkeypatch.setenv("SystemRoot", "Windows")
    monkeypatch.setattr(os, "startfile", calls.append, raising=False)
    client = TestClient(create_app())
    path = "/orders/desk/keyboard"
    assert client.post(path).json() == {"opened": True}
    assert calls == [os.path.join("Windows", "System32", "osk.exe")]

    def unavailable(_path):
        raise OSError()

    monkeypatch.setattr(os, "startfile", unavailable)
    assert client.post(path).status_code == 400

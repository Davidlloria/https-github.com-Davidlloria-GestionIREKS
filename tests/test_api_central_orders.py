from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from app.api.main import create_app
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

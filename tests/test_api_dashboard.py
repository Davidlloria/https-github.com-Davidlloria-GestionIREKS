from datetime import date, datetime
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.api.main import create_app
from app.api.routers import dashboard


def test_dashboard_is_read_only():
    paths = create_app().openapi()["paths"]
    routes = {key: value for key, value in paths.items() if key.startswith("/dashboard/")}
    assert set(routes) == {f"/dashboard/{name}" for name in ("summary", "agenda", "orders", "warehouse", "sales", "objectives")}
    assert all(set(methods) == {"get"} for methods in routes.values())


def test_agenda_limits_activity_fields(monkeypatch):
    row = SimpleNamespace(agenda_id="a", cliente_codigo=1, responsable="", fecha_seguimiento=None,
                          fecha_actividad=date(2026, 1, 1), cliente_nombre="Cliente",
                          isla_nombre="Isla", tipo="visita", estado="pendiente",
                          resumen="Cita", prioridad="normal", detalle="privado")
    summary = SimpleNamespace(pending_today=1, overdue=0, completed_today=0,
                              customers_without_follow_up=2, reactivation_rows=[],
                              island_rows=[], reactivation_metric_label="kg", generated_at=datetime.now())
    monkeypatch.setattr(dashboard, "CustomerDashboardService", lambda: SimpleNamespace(
        load_snapshot=lambda: summary, list_all_activities=lambda: [row]))
    response = TestClient(create_app()).get("/dashboard/agenda")
    assert response.status_code == 200
    data = response.json()
    assert data["pending_today"] == 1
    assert data["activities"][0]["fecha_actividad"] == "2026-01-01"
    assert "detalle" not in data["activities"][0]


def test_invalid_month_is_rejected():
    assert TestClient(create_app()).get("/dashboard/objectives?month=13").status_code == 422


def test_home_summary():
    from sqlmodel import SQLModel, Session, create_engine
    from app.services.home_summary_service import (
        Cliente, Curso, Move, Purchase, Sale, Stock, home_summary,
    )

    db = create_engine("sqlite://")
    SQLModel.metadata.create_all(db)
    today = date(2026, 4, 2)
    assert home_summary(db, today).purchase_month is None
    with Session(db) as session:
        session.add_all([
            Cliente(cliente_id="a", cliente_codigo=1),
            Cliente(cliente_id="b", cliente_codigo=2, cliente_tipo="distribuidor"),
            Purchase(cliente_id="a", anio=2026, mes=3, kg=4),
            Sale(fuente="igsa_book", periodo="2025-01", venta_kilos=2, venta_kilos_sc=1),
            Sale(fuente="igsa_pdf", periodo="2025-01", venta_kilos=4),
            Sale(fuente="ireks", periodo="2026-01", venta_kilos=0),
            Curso(curso_fecha=today, curso_nombre="Demo"),
            Stock(almacen_id="a", articulo_id="x", cantidad_total=1),
            Move(almacen_id="a", articulo_id="x", cantidad=1, articulo_caducidad=today, fecha_pedido=today),
            Move(almacen_id="a", articulo_id="y", cantidad=1, articulo_caducidad=today, fecha_pedido=today),
        ])
        session.commit()
    result = home_summary(db, today)
    assert result.expiring == 1 and result.courses == 1
    assert result.purchase_month == "2026-03"
    assert result.islands[0].total == result.islands[0].new == 1
    assert [(p.source, p.kg) for p in result.sales] == [("IGSA", 7), ("IREKS", 0)]


def test_dashboard_lots_include_all_positive_balances(monkeypatch):
    from sqlalchemy.pool import StaticPool
    from sqlmodel import SQLModel, Session, create_engine
    from app.models import AlmacenMovimiento, IngredienteIreks
    from app.services import warehouse_dashboard_service as service

    db = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(db)
    monkeypatch.setattr(service, "engine", db)
    monkeypatch.setattr(service.WarehouseSettingsService, "load", lambda self: {})
    with Session(db) as session:
        session.add(IngredienteIreks(articulo_id="a", articulo_envase_peso_total=5))
        for i in range(11):
            session.add(AlmacenMovimiento(articulo_id="a", articulo_lote=str(i), cantidad=4,
                                          articulo_caducidad=date(2020, 1, i+1) if i < 10 else None))
        for i, qty in [(0,-4), (1,-2)]:
            session.add(AlmacenMovimiento(articulo_id="a", articulo_lote=str(i), cantidad=qty,
                                          articulo_caducidad=date(2020, 1, i+1)))
        session.commit()
    client = TestClient(create_app())
    lots = client.get("/dashboard/warehouse?lots=true").json()["lots"]
    assert len(lots) == 10 and lots[-1]["caducidad"] is None
    assert lots[0]["stock_kg"] == 10
    original = client.get("/dashboard/warehouse").json()
    assert len(original["risk_rows"]) == 8
    assert original["total_stock_kg"] == sum(row["stock_kg"] for row in lots)


def test_sales_comparison_by_source(monkeypatch):
    from sqlalchemy.pool import StaticPool
    from sqlmodel import SQLModel, Session, create_engine
    from app.models import VentaMensualRaw
    from app.services import dashboard_sales_comparison as service

    db = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(db)
    monkeypatch.setattr(service, "engine", db)
    with Session(db) as session:
        for source, period, kg in [
            ("ireks", "2020-01", 10), ("ireks", "2020-02", 20), ("ireks", "2020-03", 0),
            ("ireks", "2019-01", 5), ("ireks", "2019-02", 6), ("ireks", "2019-03", 70),
            ("igsa", "2020-02", 100), ("igsa_pdf", "2019-02", 40), ("igsa_book", "2019-02", 10),
        ]:
            session.add(VentaMensualRaw(fuente=source, periodo=period, venta_kilos=kg,
                                        articulo_id="a", venta_kilos_sc=1 if kg else 0))
        session.commit()
    client = TestClient(create_app())
    path = "/dashboard/sales?source="
    data = client.get(path + "ireks").json()
    assert data["current"] == [11, 21] and data["previous"] == [6, 7]
    assert data["articles"][0]["kg"] == 32
    assert data["islands"][0]["previous"] == 13
    assert client.get(path + "igsa").json()["articles"][0]["previous"] is None
    data = client.get(path + "igsa&month=2").json()
    assert data["islands"] == [{"name": "Sin isla asignada", "kg": 101, "previous": 52}]
    assert client.get(path + "ireks&month=13").status_code == 422

    with Session(db) as session:
        for i in range(9):
            session.add(VentaMensualRaw(fuente="ireks", periodo="2020-01",
                                        articulo_id=f"extra{i}", venta_kilos=1))
        session.commit()
    result = client.get(path + "ireks&month=1").json()
    assert len(result["products"]) == 10
    assert result["articles"] == result["products"][:8]
    assert sum(row["kg"] for row in result["products"]) == 20
    assert len(client.get(path + "igsa&month=2").json()["products"]) == 1

from datetime import date, datetime
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.api.main import create_app
from app.api.routers import dashboard


def test_dashboard_is_read_only():
    paths = create_app().openapi()["paths"]
    routes = {key: value for key, value in paths.items() if key.startswith("/dashboard/")}
    assert set(routes) == {f"/dashboard/{name}" for name in ("agenda", "orders", "warehouse", "sales", "objectives")}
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

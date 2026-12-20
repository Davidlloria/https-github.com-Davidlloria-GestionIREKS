from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from openpyxl import load_workbook
from sqlmodel import Session, SQLModel, create_engine

from app.api.routers import order_excel as api
from app.api.main import create_app
from app.models import Pedido, PedidoItem
from app.services import order_export_service as legacy


@pytest.fixture
def example(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(legacy, "engine", engine)
    monkeypatch.setattr(api, "PREFS", tmp_path)
    monkeypatch.setattr(api, "_jobs", {})
    monkeypatch.setattr(api, "choose_folder", lambda _: str(tmp_path))
    service = legacy.OrderExportService()
    monkeypatch.setattr(service.orders_mail_settings, "load", lambda: {"historico_dir": str(tmp_path / "history")})
    monkeypatch.setattr(api, "OrderExportService", lambda: service)
    with Session(engine) as db:
        db.add(Pedido(pedido_id="p", almacen_id="IGSA", pedido_fecha=date(2026, 12, 17), pedido_estado="P"))
        db.add(PedidoItem(pedido_id="p", articulo_id="8102", articulo_cantidad=2))
        db.commit()
    request = SimpleNamespace(state=SimpleNamespace(actor="test"))
    preview = api.prepare("p", request)
    assert preview["lines"][0][3] == 2
    token = preview["token"]
    api.folder(token, request)
    return request, token, service


def test_excel_export(example, tmp_path, monkeypatch):
    request, token, _ = example
    dest = api.Destination(name="Nuevo.xlsx")
    path = tmp_path / "Nuevo.xlsx"
    path.write_bytes(b"antes")
    assert api.save_excel(token, dest, request)["exists"]
    assert path.read_bytes() == b"antes"
    dest.replace = True
    result = api.save_excel(token, dest, request)
    assert result["marked"]
    assert result["history"].endswith("LPA - Pedido SEMANA 51 - 17.12.2026_v1.xlsx")
    for file in [result["file"], result["history"]]:
        assert load_workbook(file)["PEDIDO"]["D10"].value == 2
    assert api.last_folder("test") == tmp_path.resolve()
    with Session(legacy.engine) as db:
        assert db.get(Pedido, "p").pedido_estado == "E"
    calls = []
    monkeypatch.setattr(api.os, "startfile", calls.append, raising=False)
    api.open_result(token, "file", request)
    api.open_result(token, "folder", request)
    assert calls == [str(path), str(tmp_path)]
    other = api.prepare("p", request)["token"]
    assert api.save_excel(other, api.Destination(name="Otra"), request)["history"].endswith("_v2.xlsx")


@pytest.mark.parametrize("step", ["save_order_excel_history", "mark_order_exported"])
def test_partial(example, tmp_path, monkeypatch, step):
    request, token, service = example
    def fail(*args):
        raise OSError("locked")
    monkeypatch.setattr(service, step, fail)
    result = api.save_excel(token, api.Destination(name="Pedido"), request)
    assert not result["marked"] and result["warning"]
    assert bool(result["history"]) == (step == "mark_order_exported")
    assert (tmp_path / "Pedido.xlsx").is_file()
    with Session(legacy.engine) as db:
        assert db.get(Pedido, "p").pedido_estado == "P"


def test_invalid(example, tmp_path):
    request, token, _ = example
    for name in ("../test", "NUL", ".xlsx", "C:otra"):
        with pytest.raises(HTTPException):
            api.save_excel(token, api.Destination(name=name), request)
    with pytest.raises(HTTPException):
        api.open_result(token, "file", request)
    with pytest.raises(HTTPException):
        api.lookup(SimpleNamespace(state=SimpleNamespace(actor="otro")), token)
    with Session(legacy.engine) as db:
        db.add(PedidoItem(pedido_id="p", articulo_id="Otro", articulo_cantidad=1))
        db.commit()
    with pytest.raises(HTTPException):
        api.save_excel(token, api.Destination(name="Pedido"), request)
    assert not list(tmp_path.glob("*.xlsx"))


def test_excel_contract():
    paths = create_app().openapi()["paths"]
    for suffix in ("prepare/{pid}", "folder/{token}", "save/{token}", "open/{token}/{kind}"):
        assert "put" in paths["/orders/desk/excel/" + suffix]

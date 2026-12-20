from datetime import date
import sys
from types import SimpleNamespace

from fastapi import HTTPException
import pytest
from sqlmodel import Session, SQLModel, create_engine

from app.api.main import create_app
from app.services import order_workspace_service as workspace
from app.api.routers import order_outlook as api
from app.models import Pedido, PedidoItem
from app.services import order_export_service as legacy


@pytest.fixture
def desk(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'orders.db'}")
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(workspace, "engine", engine)
    monkeypatch.setattr(legacy, "engine", engine)
    monkeypatch.setattr(api, "_pending", {})
    monkeypatch.setattr(api.OrdersMailSettingsService, "load",
                        lambda self: {"destino_email": "demo@example.com", "historico_dir": str(tmp_path)})
    with Session(engine) as db:
        db.add(Pedido(pedido_id="p", almacen_id="IGSA", pedido_fecha=date(2026, 12, 17)))
        db.add(PedidoItem(pedido_id="p", articulo_id="8102", articulo_cantidad=2))
        db.commit()
    calls = []
    monkeypatch.setitem(sys.modules, "pythoncom", SimpleNamespace(CoInitialize=lambda: None, CoUninitialize=lambda: None))
    monkeypatch.setattr(legacy.OrderExportService, "open_outlook_mail_with_attachment",
                        lambda self, **kw: calls.append(kw) or {"subject": kw["subject"]})
    monkeypatch.setattr(legacy.OrderExportService, "log_order_mail_event", lambda self, **kw: calls.append(kw))
    return SimpleNamespace(state=SimpleNamespace(actor="a")), calls


def message(direct=False):
    return api.Message(to_email="edited@example.com", subject="Editado", body="Hola",
                       direct=direct, confirmed=direct)


@pytest.mark.parametrize("direct", [False, True])
def test_attachment(desk, tmp_path, direct, monkeypatch):
    req, calls = desk
    view = api.prepare("p", req)
    assert view["week"] == 51 and view["lines"][0][3] == 2
    assert view["to_email"] == "demo@example.com"
    path = next(tmp_path.rglob("*.xlsx"))
    assert path.name == view["file"]
    opened = []
    monkeypatch.setattr(api.os, "startfile", opened.append, raising=False)
    api.open_attachment(view["token"], req)
    assert opened == [str(path)]
    assert api.send(view["token"], message(direct), req) == ("sent" if direct else "drafted")
    assert calls[0]["attachment_path"] == path
    assert calls[0]["destino_email"] == "edited@example.com"
    assert calls[0]["subject"] == "Editado" and calls[0]["send_direct"] == direct
    assert calls[1]["estado"] == ("ENVIADO" if direct else "BORRADOR")
    with pytest.raises(HTTPException):
        api.send(view["token"], message(direct), req)
    assert len(calls) == 2 and list(tmp_path.rglob("*.xlsx")) == [path]


def test_reject(desk, tmp_path):
    req, calls = desk
    token = api.prepare("p", req)["token"]
    body = message(True)
    body.confirmed = False
    with pytest.raises(HTTPException):
        api.send(token, body, req)
    with pytest.raises(HTTPException):
        api.send(token, message(), SimpleNamespace(state=SimpleNamespace(actor="b")))
    next(tmp_path.rglob("*.xlsx")).write_bytes(b"changed")
    with pytest.raises(HTTPException):
        api.send(token, message(), req)
    assert not calls


def test_missing_config(desk, monkeypatch, tmp_path):
    monkeypatch.setattr(api.OrdersMailSettingsService, "load", lambda self: {})
    with pytest.raises(HTTPException):
        api.prepare("p", desk[0])
    assert not list(tmp_path.rglob("*.xlsx"))


def test_contract():
    paths = create_app().openapi()["paths"]
    for suffix in ("prepare/{pid}", "open/{token}", "send/{token}"):
        assert "put" in paths["/orders/desk/outlook/" + suffix]

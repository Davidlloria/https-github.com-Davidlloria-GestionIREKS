from __future__ import annotations

import os

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest
from PySide6.QtWidgets import QApplication
from sqlmodel import Session, SQLModel, create_engine
from sqlalchemy.pool import StaticPool

from app.models import AlmacenMovimiento, Cliente, Distribuidor, IngredienteIreks
from app.services import warehouse_inventory_service as inventory_module
from app.services.warehouse_inventory_service import WarehouseInventoryService, compute_current_stock_rows
from app.ui.widgets.warehouse_page import InventariosTab


@pytest.fixture
def inventory(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(inventory_module, "engine", engine)
    with Session(engine) as session:
        session.add_all([
            Cliente(cliente_id="client-igsa", cliente_codigo=1, cliente_nombre_comercial=" IGSA ", cliente_tipo="distribuidor"),
            Cliente(cliente_id="direct", cliente_codigo=2, cliente_nombre_comercial="IGSA", cliente_tipo="directo", distribuidor_id="legacy-igsa"),
            Distribuidor(distribuidor_id="legacy-igsa", distribuidor_nombre_comercial="igsa"),
            IngredienteIreks(articulo_id="product", articulo_referencia_corta="REF", articulo_descripcion="Product"),
            AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT", cantidad=1500),
            AlmacenMovimiento(almacen_id="client-igsa", articulo_id="product", articulo_lote="LOT", cantidad=20),
            AlmacenMovimiento(almacen_id="other", articulo_id="product", articulo_lote="OTHER", cantidad=7),
        ])
        session.add_all([
            AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT", cantidad=-1)
            for _ in range(1001)
        ])
        session.commit()
    yield WarehouseInventoryService(), engine
    engine.dispose()


def test_inventory_counts_complete_ledger_and_both_igsa_identifiers(inventory):
    service, _ = inventory
    payload = service.inventory_stock_payload("client-igsa")
    assert len(payload.moves) == 1003
    assert {item.articulo_id for item in payload.items} == {"product"}
    rows = compute_current_stock_rows(payload.moves)
    assert [(row["lote"], row["cantidad"]) for row in rows] == [("LOT", 519)]
    all_rows = compute_current_stock_rows(service.inventory_stock_payload().moves)
    assert {row["lote"]: row["cantidad"] for row in all_rows} == {"LOT": 519, "OTHER": 7}
    assert service.inventory_stock_payload("missing").moves == []
    assert service.inventory_stock_payload("direct").moves == []
    legacy_rows = compute_current_stock_rows(service.inventory_stock_payload("legacy-igsa").moves)
    assert legacy_rows[0]["cantidad"] == 499


def test_movement_api_keeps_exact_filter_and_pagination(inventory):
    service, _ = inventory
    payload = service.movement_payload_serializable("legacy-igsa", limit=2, offset=1000)
    assert payload.total == 1002
    assert payload.limit == 2
    assert payload.offset == 1000
    assert len(payload.items) == 2
    assert sum(item.cantidad for item in payload.items) == 1499
    assert len(service.stock_payload("legacy-igsa").moves) == 1000


def test_inventory_does_not_guess_ambiguous_or_partial_names(inventory):
    service, engine = inventory
    with Session(engine) as session:
        session.add(Distribuidor(distribuidor_id="duplicate", distribuidor_nombre_comercial="IGSA"))
        session.commit()
    assert len(service.inventory_stock_payload("client-igsa").moves) == 1
    with Session(engine) as session:
        client = session.get(Cliente, "client-igsa")
        client.cliente_nombre_comercial = "IGSA Tenerife"
        session.add(client)
        session.commit()
    assert len(service.inventory_stock_payload("client-igsa").moves) == 1
    with Session(engine) as session:
        client = session.get(Cliente, "client-igsa")
        client.distribuidor_id = "legacy-igsa"
        session.add(client)
        session.commit()
    assert len(service.inventory_stock_payload("client-igsa").moves) == 1003


def test_count_tab_shows_complete_igsa_stock_when_filter_changes(inventory):
    app = QApplication.instance() or QApplication([])
    tab = InventariosTab()
    try:
        assert tab.table.rowCount() == 2
        tab.set_almacen_filter("client-igsa")
        assert tab.table.rowCount() == 1
        assert tab.table.item(0, 0).text() == "REF"
        assert tab.table.item(0, 4).text() == "519.00"
        tab.set_almacen_filter("other")
        assert tab.table.rowCount() == 1
        assert tab.table.item(0, 4).text() == "7.00"
        tab.set_almacen_filter("missing")
        assert tab.table.rowCount() == 0
        tab.set_almacen_filter("")
        assert tab.table.rowCount() == 2
    finally:
        tab.close()
        tab.deleteLater()
        app.processEvents()

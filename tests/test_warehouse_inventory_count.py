from __future__ import annotations

from datetime import date
import os

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest
from PySide6.QtWidgets import QApplication, QFileDialog, QMessageBox, QPushButton
from sqlmodel import Session, SQLModel, create_engine, select
from sqlalchemy import delete
from sqlalchemy.pool import StaticPool

from app.models import AlmacenMovimiento, Cliente, Distribuidor, IngredienteIreks, InventarioCabecera, InventarioDetalle, Pedido, PedidoItem
from app.services import monthly_orders_service, warehouse_movement_service
from app.services import warehouse_inventory_service as inventory_module
from app.services.warehouse_inventory_service import WarehouseInventoryService, compute_current_stock_rows
from app.services.warehouse_inventory_adjustment_flow_service import WarehouseInventoryAdjustmentFlowService
from app.services.warehouse_history_flow_service import WarehouseHistoryFlowService
from app.services.warehouse_count_template_flow_service import WarehouseCountTemplateFlowResult
from app.ui.widgets.warehouse_page import InventariosTab, StockTab, WarehouseSettingsService


@pytest.fixture
def inventory(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(inventory_module, "engine", engine)
    monkeypatch.setattr(warehouse_movement_service, "engine", engine)
    monkeypatch.setattr(monthly_orders_service, "engine", engine)
    with Session(engine) as session:
        session.add_all([
            Cliente(cliente_id="client-igsa", cliente_codigo=1, cliente_nombre_comercial=" IGSA ", cliente_tipo="distribuidor"),
            Cliente(cliente_id="direct", cliente_codigo=2, cliente_nombre_comercial="IGSA", cliente_tipo="directo", distribuidor_id="legacy-igsa"),
            Distribuidor(distribuidor_id="legacy-igsa", distribuidor_nombre_comercial="igsa"),
            IngredienteIreks(articulo_id="product", articulo_referencia_corta="REF", articulo_descripcion="Product"),
            AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT", cantidad=1500, fecha_pedido=date(2026, 1, 1), articulo_caducidad=date(2027, 1, 1)),
            AlmacenMovimiento(almacen_id="client-igsa", articulo_id="product", articulo_lote="LOT", cantidad=20, fecha_pedido=date(2026, 1, 1), articulo_caducidad=date(2027, 1, 1)),
            AlmacenMovimiento(almacen_id="other", articulo_id="product", articulo_lote="OTHER", cantidad=7),
        ])
        session.add_all([
            AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT", cantidad=-1, fecha_pedido=date(2026, 1, 1), articulo_caducidad=date(2027, 1, 1))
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


def test_warehouse_read_filters_share_igsa_scope(inventory):
    _, engine = inventory
    movements = warehouse_movement_service.WarehouseMovementService()
    for mode, count in (("in", 2), ("out", 1001), ("all", 1003)):
        rows = movements.movement_payload(almacen_id="client-igsa", mode=mode)[0]
        assert len(rows) == count
        assert {row.articulo_lote for row in rows} == {"LOT"}
    assert len(movements.movement_payload(mode="all")[0]) == 1004
    assert movements.movement_payload(almacen_id="direct")[0] == []
    assert len(movements.expiration_payload("client-igsa")[0]) == 1003

    with Session(engine) as session:
        for warehouse in ("legacy-igsa", "client-igsa", "other"):
            session.add(Pedido(pedido_id=warehouse, almacen_id=warehouse, pedido_numero=warehouse))
            session.add(PedidoItem(pedido_id=warehouse, articulo_id="product", articulo_cantidad=2))
        session.commit()
    monthly = monthly_orders_service.MonthlyOrdersService()
    assert monthly.available_years_for(almacen_id="client-igsa") == [2026]
    assert {row.pedido_id for row in monthly.product_order_details_for(
        articulo_id="product", almacen_id="client-igsa",
    )} == {"legacy-igsa", "client-igsa"}


def test_stock_tab_filters_igsa_using_all_its_movements(inventory, monkeypatch):
    monkeypatch.setattr(WarehouseSettingsService, "load", lambda self: {})
    app = QApplication.instance() or QApplication([])
    tab = StockTab()
    try:
        assert tab.table.rowCount() == 2
        tab.set_almacen_filter("client-igsa")
        assert tab.table.rowCount() == 1
        assert tab.stock_units_summary.text() == "519 uds"
        tab.set_almacen_filter("direct")
        assert tab.table.rowCount() == 0
        tab.set_almacen_filter("")
        assert tab.table.rowCount() == 2
    finally:
        tab.close()
        tab.deleteLater()
        app.processEvents()

def test_inventory_adjustment_uses_distributor_for_all_saved_rows(inventory):
    service, engine = inventory
    flow = WarehouseInventoryAdjustmentFlowService(inventory_service=service)
    prepared = flow.prepare_adjustments([
        {"articulo_id": "product", "articulo_lote": "LOT", "articulo_caducidad_iso": "2027-01-01",
         "teorico_text": "519", "conteo_text": "522", "peso": 2},
    ], almacen_id="client-igsa")
    assert prepared.status == "ready"
    assert prepared.pending[0]["mov"].almacen_id == "legacy-igsa"
    assert flow.apply_adjustments(prepared, almacen_id="other", contador="A", aprobador="B").status == "error"
    with Session(engine) as session:
        assert list(session.exec(select(InventarioCabecera))) == []

    result = flow.apply_adjustments(prepared, almacen_id="client-igsa", contador="A", aprobador="B")
    assert (result.status, result.applied_count) == ("success", 1)
    with Session(engine) as session:
        header = session.exec(select(InventarioCabecera)).one()
        detail = session.exec(select(InventarioDetalle)).one()
        move = session.exec(select(AlmacenMovimiento).where(
            AlmacenMovimiento.pedido_numero == header.inventario_id,
        )).one()
        assert header.almacen_id == detail.almacen_id == move.almacen_id == "legacy-igsa"
        assert detail.diferencia_uds == move.cantidad == 3
        assert detail.inventario_id == header.inventario_id
    history = WarehouseHistoryFlowService(inventory_service=service).load_history("client-igsa")
    assert history.selected_id == header.inventario_id
    assert [row.inventario_id for row in history.export_payload.headers] == [header.inventario_id]
    assert service.history_payload("client-igsa").total == 0


def test_switching_warehouse_discards_prepared_inventory_adjustment(inventory, monkeypatch):
    _, engine = inventory
    monkeypatch.setattr(QMessageBox, "information", lambda *args: None)
    monkeypatch.setattr(QMessageBox, "question", lambda *args: pytest.fail("No debe pedir aprobación tras cambiar de almacén"))
    app = QApplication.instance() or QApplication([])
    tab = InventariosTab()
    try:
        tab.set_almacen_filter("client-igsa")
        tab.table.item(0, 5).setText("521")
        tab._prepare_adjustments()
        assert tab._adjustment_flow_result.status == "ready"
        assert tab.pending_label.text() == "Pendientes: 1"
        tab.set_almacen_filter("other")
        tab.set_almacen_filter("client-igsa")
        assert tab._adjustment_flow_result.status == "idle"
        assert tab.pending_label.text() == tab.view.pending_label
        tab._apply_adjustments()
        with Session(engine) as session:
            assert list(session.exec(select(InventarioCabecera))) == []
    finally:
        tab.close()
        tab.deleteLater()
        app.processEvents()


@pytest.mark.parametrize("change", ["edit", "import"])
def test_changed_count_requires_preparing_again_before_applying(inventory, monkeypatch, change):
    _, engine = inventory
    notices = []
    approvals = []
    monkeypatch.setattr(QMessageBox, "information", lambda _parent, _title, message: notices.append(message))

    def approve(*args):
        approvals.append(args)
        return QMessageBox.StandardButton.Yes

    monkeypatch.setattr(QMessageBox, "question", approve)
    app = QApplication.instance() or QApplication([])
    tab = InventariosTab()
    try:
        tab.set_almacen_filter("client-igsa")
        tab.counter_input.setText("Contador")
        tab.approver_input.setText("Aprobador")
        tab.table.item(0, 5).setText("521")
        tab._prepare_adjustments()
        assert tab.pending_label.text() == "Pendientes: 1"

        if change == "edit":
            tab.table.item(0, 5).setText("523")
        else:
            monkeypatch.setattr(QFileDialog, "getOpenFileName", lambda *args: ("conteo.xlsx", ""))
            monkeypatch.setattr(tab.count_template_flow_service, "read_import_file", lambda _path:
                WarehouseCountTemplateFlowResult(status="ready", mapping={("product", "LOT"): "523"}))
            tab._import_count_template()
        assert tab.table.item(0, 5).text() == "523"
        assert tab.table.item(0, 6).text() == "4.00"
        assert tab.pending_label.text() == tab.view.pending_label

        tab._apply_adjustments()
        assert not approvals
        assert "Preparar ajustes" in notices[-1]
        with Session(engine) as session:
            assert list(session.exec(select(InventarioCabecera))) == []

        tab._prepare_adjustments()
        tab._apply_adjustments()
        assert len(approvals) == 1
        with Session(engine) as session:
            detail = session.exec(select(InventarioDetalle)).one()
            assert (detail.conteo_uds, detail.diferencia_uds) == (523, 4)
    finally:
        tab.close()
        tab.deleteLater()
        app.processEvents()


def test_stale_stock_reports_all_changed_adjustment_lines_and_writes_nothing(inventory):
    service, engine = inventory
    with Session(engine) as session:
        session.add(AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product",
                                      articulo_lote="SECOND", cantidad=10))
        session.commit()

    flow = WarehouseInventoryAdjustmentFlowService(inventory_service=service)
    prepared = flow.prepare_adjustments([
        {"articulo_id": "product", "articulo_lote": "LOT", "articulo_caducidad_iso": "2027-01-01",
         "teorico_text": "519", "conteo_text": "521"},
        {"articulo_id": "product", "articulo_lote": "SECOND", "teorico_text": "10", "conteo_text": "8"},
    ], almacen_id="client-igsa")
    with Session(engine) as session:
        session.add_all([
            AlmacenMovimiento(almacen_id="client-igsa", articulo_id="product", articulo_lote=" LOT ",
                              articulo_caducidad=date(2027, 1, 1), cantidad=5),
            AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="SECOND", cantidad=-2),
        ])
        session.commit()
        before = len(list(session.exec(select(AlmacenMovimiento))))

    result = flow.apply_adjustments(prepared, almacen_id="client-igsa", contador="A", aprobador="B")
    assert result.status == "stale_stock"
    assert "REF · lote LOT · caducidad 2027-01-01 · teórico 519, actual 524" in result.message
    assert "REF · lote SECOND · caducidad sin fecha · teórico 10, actual 8" in result.message
    with Session(engine) as session:
        assert list(session.exec(select(InventarioCabecera))) == []
        assert list(session.exec(select(InventarioDetalle))) == []
        assert len(list(session.exec(select(AlmacenMovimiento)))) == before


def test_same_lot_with_different_expiry_or_warehouse_does_not_block(inventory):
    service, engine = inventory
    flow = WarehouseInventoryAdjustmentFlowService(inventory_service=service)
    prepared = flow.prepare_adjustments([
        {"articulo_id": "product", "articulo_lote": "LOT", "articulo_caducidad_iso": "2027-01-01",
         "teorico_text": "519", "conteo_text": "521"},
    ], almacen_id="client-igsa")
    with Session(engine) as session:
        session.add_all([
            AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT",
                              articulo_caducidad=date(2028, 1, 1), cantidad=5),
            AlmacenMovimiento(almacen_id="other", articulo_id="product", articulo_lote="LOT",
                              articulo_caducidad=date(2027, 1, 1), cantidad=5),
            AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="different", articulo_lote="LOT",
                              articulo_caducidad=date(2027, 1, 1), cantidad=5),
        ])
        session.commit()
    result = flow.apply_adjustments(prepared, almacen_id="client-igsa", contador="A", aprobador="B")
    assert (result.status, result.applied_count) == ("success", 1)


def test_stock_change_discards_preparation_even_when_display_rounding_hides_it(inventory, monkeypatch):
    _, engine = inventory
    warnings = []
    monkeypatch.setattr(QMessageBox, "information", lambda *args: None)
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    monkeypatch.setattr(QMessageBox, "warning", lambda _parent, _title, message: warnings.append(message))
    app = QApplication.instance() or QApplication([])
    tab = InventariosTab()
    try:
        tab.set_almacen_filter("client-igsa")
        tab.counter_input.setText("A")
        tab.approver_input.setText("B")
        tab.table.item(0, 5).setText("521")
        tab._prepare_adjustments()
        with Session(engine) as session:
            session.add(AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT",
                                         articulo_caducidad=date(2027, 1, 1), cantidad=0.001))
            session.commit()
        tab._apply_adjustments()
        assert len(warnings) == 1
        assert "actual 519.001" in warnings[0]
        assert tab._adjustment_flow_result.status == "idle"
        assert tab.pending_label.text() == tab.view.pending_label
        with Session(engine) as session:
            assert list(session.exec(select(InventarioCabecera))) == []
    finally:
        tab.close()
        tab.deleteLater()
        app.processEvents()

def test_refresh_keeps_counts_by_lot_and_expiry_within_the_selected_warehouse(inventory, monkeypatch):
    _, engine = inventory
    first_expiry = date(2027, 1, 1)
    second_expiry = date(2028, 1, 1)
    with Session(engine) as session:
        product = session.exec(select(IngredienteIreks)).one()
        product.articulo_envase_peso_total = 2
        session.add_all([
            AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT",
                              articulo_caducidad=second_expiry, cantidad=9),
            AlmacenMovimiento(almacen_id="other", articulo_id="product", articulo_lote="LOT",
                              articulo_caducidad=first_expiry, cantidad=7),
        ])
        session.commit()
    monkeypatch.setattr(QMessageBox, "information", lambda *args: None)
    monkeypatch.setattr(QMessageBox, "question", lambda *args: pytest.fail("A refresh must invalidate the prepared adjustment"))
    app = QApplication.instance() or QApplication([])
    tab = InventariosTab()

    def row_for(expiry):
        return next(i for i in range(tab.table.rowCount()) if tab.table.item(i, 3).text() == expiry.strftime("%d/%m/%Y"))

    try:
        tab.set_almacen_filter("client-igsa")
        tab.table.item(row_for(first_expiry), 5).setText("0")
        tab.table.item(row_for(second_expiry), 5).setText("7")
        tab._prepare_adjustments()
        assert tab._adjustment_flow_result.status == "ready"
        with Session(engine) as session:
            session.add(AlmacenMovimiento(almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT",
                                         articulo_caducidad=second_expiry, cantidad=3))
            session.commit()

        refresh = next(button for button in tab.findChildren(QPushButton) if button.text() == tab.view.refresh_button_label)
        refresh.click()
        first, second = row_for(first_expiry), row_for(second_expiry)
        assert tab.table.item(first, 5).text() == "0"
        assert [tab.table.item(second, i).text() for i in range(4, 8)] == ["12.00", "7", "-5.00", "-10.00 kg"]
        assert tab._adjustment_flow_result.status == "idle"
        tab._apply_adjustments()
        with Session(engine) as session:
            assert list(session.exec(select(InventarioCabecera))) == []

        tab._prepare_adjustments()
        assert {item["articulo_caducidad"]: item["diferencia_uds"] for item in tab._adjustment_flow_result.pending} == {
            first_expiry: -519, second_expiry: -5,
        }
        tab.set_almacen_filter("other")
        assert tab.table.item(row_for(first_expiry), 5).text() == ""
        tab.set_almacen_filter("client-igsa")
        assert tab.table.item(row_for(first_expiry), 5).text() == ""
        assert tab.table.item(row_for(second_expiry), 5).text() == ""
    finally:
        tab.close()
        tab.deleteLater()
        app.processEvents()

@pytest.mark.parametrize(("stock_change", "theoretical"), [(-519, 0), (-522, -3), (None, 0)])
def test_refresh_keeps_counted_lot_when_theoretical_is_not_positive(
    inventory, monkeypatch, stock_change, theoretical,
):
    service, engine = inventory
    expiry = date(2027, 1, 1)
    monkeypatch.setattr(QMessageBox, "information", lambda *args: None)
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    app = QApplication.instance() or QApplication([])
    tab = InventariosTab()
    try:
        tab.set_almacen_filter("client-igsa")
        tab.counter_input.setText("Contador")
        tab.approver_input.setText("Aprobador")
        tab.table.item(0, 5).setText("3")
        tab._prepare_adjustments()
        assert tab._adjustment_flow_result.status == "ready"

        with Session(engine) as session:
            if stock_change is None:
                session.exec(delete(AlmacenMovimiento).where(AlmacenMovimiento.articulo_lote == "LOT"))
            else:
                session.add(AlmacenMovimiento(
                    almacen_id="legacy-igsa", articulo_id="product", articulo_lote="LOT",
                    articulo_caducidad=expiry, cantidad=stock_change,
                ))
            session.add(AlmacenMovimiento(
                almacen_id="legacy-igsa", articulo_id="product", articulo_lote="UNCOUNTED", cantidad=-5,
            ))
            session.commit()

        assert compute_current_stock_rows(service.inventory_stock_payload("client-igsa").moves) == []
        tab.reload()
        assert tab.table.rowCount() == 1
        assert [tab.table.item(0, col).text() for col in (0, 2, 3, 4, 5, 6)] == [
            "REF", "LOT", "01/01/2027", f"{theoretical:.2f}", "3", f"{3 - theoretical:.2f}",
        ]
        assert tab._adjustment_flow_result.status == "idle"

        tab._prepare_adjustments()
        assert tab._adjustment_flow_result.pending[0]["teorico_uds"] == theoretical
        tab._apply_adjustments()
        with Session(engine) as session:
            detail = session.exec(select(InventarioDetalle)).one()
            assert (detail.teorico_uds, detail.conteo_uds, detail.diferencia_uds) == (theoretical, 3, 3 - theoretical)
        rows = compute_current_stock_rows(service.inventory_stock_payload("client-igsa").moves)
        assert [(row["lote"], row["cantidad"]) for row in rows] == [("LOT", 3)]
    finally:
        tab.close()
        tab.deleteLater()
        app.processEvents()

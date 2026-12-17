import os
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest
from PySide6.QtCore import QDate
from PySide6.QtWidgets import QApplication, QMessageBox
from sqlmodel import Session, SQLModel, create_engine, select
from sqlalchemy.pool import StaticPool

from app.models import AlmacenCatalogo, AlmacenMovimiento, Cliente, IngredienteIreks, TarifaPrecioIreks
from app.services.customer_forecast_service import CustomerForecastService, ForecastLot, ForecastProduct
from app.ui.widgets.customer_forecast_dialog import CustomerForecastDialog, ForecastArticleDialog
from app.ui.widgets.customers_page import CustomersPage


@pytest.mark.parametrize("customer_type,distributor_id,tariff,expected", [
    ("indirecto", "", "Distribuidor", [Decimal("12.345"), None, None]),
    ("", "", "Distribuidor", [Decimal("12.345"), None, None]),
    ("distribuidor", "other", "Distribuidor", [Decimal("12.345"), None, None]),
    ("directo", "", "IREKS", [Decimal("99"), Decimal("99"), None]),
    (" DIRECTO ", "other", "IREKS", [Decimal("99"), Decimal("99"), None]),
])
def test_catalog_uses_customer_type_exact_year_and_active_products(customer_type, distributor_id, tariff, expected):
    engine = create_engine("sqlite://", poolclass=StaticPool)
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([
            Cliente(cliente_id="c", cliente_tipo=customer_type, distribuidor_id=distributor_id),
            IngredienteIreks(articulo_id="a", distribuidor_id="d", articulo_descripcion="A"),
            IngredienteIreks(articulo_id="b", distribuidor_id="d", articulo_descripcion="B"),
            IngredienteIreks(articulo_id="c", distribuidor_id="other", articulo_descripcion="C"),
            IngredienteIreks(articulo_id="e", distribuidor_id="d", articulo_status_activo=False),
            TarifaPrecioIreks(articulo_id="a", tarifa_ano=2026, precio_distribuidor=12.345, precio_fabricante=99),
            TarifaPrecioIreks(articulo_id="b", tarifa_ano=2026, precio_distribuidor=0, precio_fabricante=99),
            TarifaPrecioIreks(articulo_id="b", tarifa_ano=2025, precio_distribuidor=10),
            TarifaPrecioIreks(articulo_id="c", tarifa_ano=2026, precio_distribuidor=0, precio_fabricante=0),
        ])
        session.commit()
    service = CustomerForecastService(engine)
    name, products = service.catalog("c", 2026)
    assert name == tariff
    assert [p.price for p in products] == expected
    assert service.amount(1, Decimal("12.345")) == Decimal("12.35")
    assert service.amount(3, Decimal("12.345")) == Decimal("37.04")
    assert service.amount(2, None) is None
    assert all(p.price is None for p in service.catalog("c", 2027)[1])
    with pytest.raises(ValueError, match="cliente"):
        service.catalog("missing", 2026)
    with pytest.raises(ValueError):
        service.amount(0, Decimal("2"))
    with Session(engine) as session:
        assert len(session.exec(select(TarifaPrecioIreks)).all()) == 4


class FakeService(CustomerForecastService):
    def __init__(self):
        pass

    def catalog(self, customer_id, year):
        return "Distribuidor", [ForecastProduct("Producto", Decimal("12.345")), ForecastProduct("Sin precio", None)]

    def lots(self, article_id):
        return []


_APP = None


def application():
    global _APP
    _APP = QApplication.instance() or QApplication([])
    return _APP


def test_dialog_quantities_dates_duplicates_missing_price_and_discard(monkeypatch):
    application()
    dialog = CustomerForecastDialog(SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente"), service=FakeService())
    assert dialog.distributor.text() == "Tarifa aplicada: Distribuidor"
    dialog._add_line(dialog._catalog[0])
    dialog._add_line(dialog._catalog[0])
    assert dialog.table.rowCount() == 2
    assert not dialog.year.isEnabled()
    dialog.table.cellWidget(0, 1).setValue(3)
    assert dialog.table.item(0, 3).text() == "37,04"
    assert "49,39" in dialog.total.text()
    assert dialog.table.item(0, 6).text() == "Fechas pendientes"
    dialog.table.cellWidget(0, 4).setDate(QDate(2026, 11, 10))
    dialog.table.cellWidget(0, 5).setDate(QDate(2026, 11, 9))
    assert "Caduca antes de la entrega" in dialog.table.item(0, 6).text()
    dialog.table.cellWidget(0, 5).setDate(QDate(2027, 1, 10))
    assert dialog.table.item(0, 6).text() == ""
    dialog._add_line(dialog._catalog[1])
    assert "Incompleto" in dialog.total.text()
    assert dialog.table.item(2, 3).text() == "Pendiente"
    assert dialog.table.editTriggers() == dialog.table.EditTrigger.NoEditTriggers
    monkeypatch.setattr(QMessageBox, "question", lambda *a: QMessageBox.StandardButton.No)
    dialog.show()
    dialog.reject()
    assert dialog.isVisible()
    monkeypatch.setattr(QMessageBox, "question", lambda *a: QMessageBox.StandardButton.Yes)
    dialog.reject()
    assert not dialog.isVisible()
    dialog.deleteLater()


def test_dialog_load_failure_disables_add():
    application()
    service = FakeService()
    def fail(*args):
        raise ValueError("Sin distribuidor")
    service.catalog = fail
    dialog = CustomerForecastDialog(SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente"), service=service)
    assert not dialog.add_button.isEnabled()
    assert "Sin distribuidor" in dialog.distributor.text()
    dialog.close()


def test_customer_button_opens_selected_customer(monkeypatch):
    application()
    monkeypatch.setattr(CustomersPage, "reload", lambda self: None)
    page = CustomersPage()
    tab = page.forecast_history
    buttons = [tab.new_button, tab.edit_button, tab.delete_button]
    assert [button.text() for button in buttons] == ["Nuevo", "Editar", "Eliminar"]
    assert all(not b.isEnabled() and not b.icon().isNull() for b in buttons)
    monkeypatch.setattr(tab.service, "history", lambda _: [])
    customer = SimpleNamespace(cliente_id="c")
    monkeypatch.setattr(page, "_selected_row", lambda: customer)
    calls = []
    monkeypatch.setattr("app.ui.widgets.customers_page.CustomerForecastDialog", lambda c, p: SimpleNamespace(exec=lambda: calls.append(c)))
    page.customer_tabs.setCurrentWidget(tab)
    assert not tab.edit_button.isEnabled() and not tab.delete_button.isEnabled()
    tab.new_button.click()
    assert calls == [customer]
    page.close()


def test_lots_net_stock_separates_warehouses_dates_and_products():
    engine = create_engine("sqlite://", poolclass=StaticPool)
    SQLModel.metadata.create_all(engine)
    expiry = date(2027, 1, 1)
    with Session(engine) as session:
        session.add(AlmacenCatalogo(almacen_id="w1", almacen_nombre="Principal"))
        for warehouse, article, lot, cad, quantity in [
            ("w1", "a", "L1", expiry, 10),
            ("w1", "a", "L1", expiry, -4),
            ("w2", "a", "L1", expiry, 2),
            ("w1", "a", "L1", date(2027, 2, 1), 3),
            ("w1", "a", "L2", None, 4),
            ("w1", "a", "ZERO", expiry, 2),
            ("w1", "a", "ZERO", expiry, -2),
            ("w1", "a", "NEG", expiry, -1),
            ("w1", "other", "OTHER", expiry, 100),
        ]:
            session.add(AlmacenMovimiento(almacen_id=warehouse, articulo_id=article,
                articulo_lote=lot, articulo_caducidad=cad, cantidad=quantity))
        session.commit()
    lots = CustomerForecastService(engine).lots("a")
    assert len(lots) == 4
    assert [(l.warehouse_id, l.lot, l.available) for l in lots] == [
        ("w1", "L1", Decimal("6")), ("w2", "L1", Decimal("2")),
        ("w1", "L1", Decimal("3")), ("w1", "L2", Decimal("4")),
    ]
    assert lots[0].warehouse_name == "Principal"
    assert lots[-1].expiry is None
    assert CustomerForecastService(engine).lots("missing") == []
    with Session(engine) as session:
        assert sum(m.cantidad for m in session.exec(select(AlmacenMovimiento))) == 114


def test_occurrence_search_and_lot_lines(monkeypatch):
    application()
    service = FakeService()
    service.catalog = lambda *args: ("Distribuidor", [
        ForecastProduct("ABC123 · Mezcla centéno", Decimal("10"), "a"),
        ForecastProduct("XYZ · Trigo", Decimal("20"), "b"),
    ])
    service.lots = lambda article: [
        ForecastLot("w", "Principal", "L1", date(2027, 1, 1), Decimal("6")),
        ForecastLot("w", "Principal", "L2", date(2027, 2, 1), Decimal("4")),
    ] if article == "a" else []
    dialog = CustomerForecastDialog(SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente"), service=service)
    picker = ForecastArticleDialog(dialog._catalog, service)
    picker.search.setText("CENTENO bc12")
    assert picker.products.count() == 1
    assert picker.lots.rowCount() == 2
    assert not picker.add_button.isEnabled()
    picker.lots.selectRow(0)
    picker.add_button.click()
    assert picker.result() == picker.DialogCode.Accepted
    dialog._add_line(*picker.selection)
    dialog.table.cellWidget(0, 1).setValue(6)
    assert dialog.table.cellWidget(0, 5).date() == QDate(2027, 1, 1)
    assert not dialog.table.cellWidget(0, 5).isEnabled()
    second = ForecastArticleDialog(dialog._catalog, service)
    second.search.setText("bc12")
    second.lots.selectRow(1)
    second.lots.cellDoubleClicked.emit(1, 0)
    dialog._add_line(*second.selection)
    dialog.table.cellWidget(1, 1).setValue(4)
    assert dialog.table.cellWidget(1, 5).date() == QDate(2027, 2, 1)
    assert "100,00" in dialog.total.text()
    assert "supera" not in dialog.table.item(0, 6).text()
    dialog._add_line(*picker.selection)
    assert "supera" in dialog.table.item(0, 6).text()
    assert "supera" in dialog.status.text()
    dialog.remove_button.click()
    assert "supera" not in dialog.table.item(0, 6).text()
    picker.search.setText("no existe")
    assert picker.products.count() == 0
    assert picker.lots.rowCount() == 0
    assert not picker.add_button.isEnabled()
    assert not picker.unconfirmed.isEnabled()
    picker.search.setText("TRIG")
    assert picker.lots.rowCount() == 0
    picker.unconfirmed.click()
    dialog._add_line(*picker.selection)
    assert dialog.table.cellWidget(2, 5).isEnabled()
    assert dialog.table.item(2, 7).text() == "Sin confirmar"
    picker.search.clear()
    assert picker.products.count() == 2
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    dialog.close()


def test_add_article_opens_picker_and_cancel_keeps_forecast(monkeypatch):
    application()
    from app.ui.widgets import customer_forecast_dialog as module
    dialog = CustomerForecastDialog(SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente"), service=FakeService())
    assert dialog.add_button.text() == "Añadir artículo"
    assert not hasattr(dialog, "search")
    class Picker:
        selection = None
        def __init__(self, products, service, parent):
            self.selection = (products[0], None)
        def exec(self):
            return CustomerForecastDialog.DialogCode.Rejected
    monkeypatch.setattr(module, "ForecastArticleDialog", Picker)
    dialog.add_button.click()
    assert dialog.table.rowCount() == 0
    monkeypatch.setattr(Picker, "exec", lambda self: CustomerForecastDialog.DialogCode.Accepted)
    dialog.add_button.click()
    assert dialog.table.rowCount() == 1
    assert dialog.table.rowHeight(0) >= dialog.table.cellWidget(0, 4).sizeHint().height()
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    dialog.close()


def test_text_inputs_keyboard_paste_validation_and_no_warehouse(monkeypatch):
    from PySide6.QtTest import QTest
    from PySide6.QtWidgets import QLineEdit, QSpinBox
    application()
    dialog = CustomerForecastDialog(SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente"), service=FakeService())
    assert isinstance(dialog.year, QLineEdit)
    dialog.year.selectAll()
    QTest.keyClicks(dialog.year, "2027")
    assert dialog.year.value() == 2027
    dialog.year.clear()
    assert not dialog.add_button.isEnabled()
    dialog.year.setText("2026")
    assert dialog.add_button.isEnabled()
    lot = ForecastLot("w", "Nombre oculto", "LOTE123", date(2027, 1, 1), Decimal("100"))
    dialog._add_line(dialog._catalog[0], lot)
    quantity = dialog.table.cellWidget(0, 1)
    assert isinstance(quantity, QLineEdit)
    assert not isinstance(dialog.year, QSpinBox)
    assert not isinstance(quantity, QSpinBox)
    assert dialog.table.item(0, 7).text() == "LOTE123"
    quantity.selectAll()
    QTest.keyClicks(quantity, "12")
    assert quantity.value() == 12
    assert "148,14" in dialog.total.text()
    QApplication.clipboard().setText("25")
    quantity.selectAll()
    quantity.paste()
    assert quantity.value() == 25
    for bad in ("", "0", "1000001", "abc", "1.000"):
        quantity.setText(bad)
        assert not dialog.excel_button.isEnabled()
        assert "pendiente" in dialog.total.text()
    quantity.setText("3")
    assert dialog.excel_button.isEnabled()
    picker = ForecastArticleDialog(dialog._catalog, FakeService())
    assert picker.lots.columnCount() == 3
    assert all("almac" not in picker.lots.horizontalHeaderItem(c).text().lower() for c in range(3))
    picker.close()
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    dialog.close()


def test_export_excel_cancel_failure_and_current_values(monkeypatch):
    from app.ui.widgets import customer_forecast_dialog as module
    monkeypatch.setattr(CustomerForecastDialog, "_select_columns", lambda *args: tuple(range(11)))
    application()
    dialog = CustomerForecastDialog(SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente"), service=FakeService())
    assert not dialog.excel_button.isEnabled()
    dialog._add_line(dialog._catalog[0])
    dialog.table.cellWidget(0, 1).setText("3")
    dialog.table.cellWidget(0, 4).setDate(QDate(2027, 2, 1))
    calls = []
    monkeypatch.setattr(module, "export_forecast_excel", lambda *args: calls.append(args))
    monkeypatch.setattr(module.QFileDialog, "getSaveFileName", lambda *args: ("", ""))
    dialog.excel_button.click()
    assert calls == []
    monkeypatch.setattr(module.QFileDialog, "getSaveFileName", lambda *args: ("test_forecast", ""))
    monkeypatch.setattr(QMessageBox, "information", lambda *args: None)
    dialog.excel_button.click()
    assert calls[0][0] == "test_forecast.xlsx"
    assert calls[0][4][0][2:7] == [3, Decimal("12.345"), Decimal("37.04"), date(2027, 2, 1), None]
    errors = []
    def fail(*args):
        raise PermissionError("Archivo abierto")
    monkeypatch.setattr(module, "export_forecast_excel", fail)
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: errors.append(args))
    dialog.excel_button.click()
    assert "Archivo abierto" in errors[0][2]
    assert dialog.table.rowCount() == 1
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    dialog.close()


def test_export_workbook_numbers_dates_pending_and_literal_text():
    from pathlib import Path
    from uuid import uuid4
    from openpyxl import load_workbook
    from app.services.customer_forecast_export_service import export_forecast_excel
    folder = Path(".tmp") / f"forecast-export-{uuid4().hex}"
    folder.mkdir(parents=True)
    path = folder / "forecast.xlsx"
    try:
        export_forecast_excel(path, "Cliente", "Distribuidor", 2026, [
            ["=PRODUCTO", "00123", 3, Decimal("12.345"), Decimal("37.04"), date(2027, 1, 1), date(2027, 2, 1), ""],
            ["Otro", "Sin confirmar", 2, None, None, None, None, "Fechas pendientes"],
        ])
        wb = load_workbook(path)
        ws = wb.active
        assert ws["A4"].data_type == "s"
        assert ws["A4"].value == "=PRODUCTO"
        assert ws["B4"].value == "00123"
        assert ws["C4"].value == 3
        assert ws["D4"].value == 12.345
        assert ws["E4"].value == 37.04
        assert ws["F4"].value.date() == date(2027, 1, 1)
        assert ws["F5"].value == "Pendiente"
        assert "Sin tarifa" in ws["H5"].value
        assert ws["E5"].value is None
        assert ws["A6"].value == "Subtotal valorado (incompleto)"
        assert ws["E6"].value == 37.04
        assert ws.freeze_panes == "A4"
        assert all("almac" not in str(c.value).lower() for row in ws for c in row)
        wb.close()
    finally:
        if path.exists():
            path.unlink()
        folder.rmdir()


@pytest.mark.parametrize("kind", ["Presupuesto", "Previsión"])
def test_local_preview(monkeypatch, kind):
    from PySide6.QtWidgets import QDialog, QTextEdit, QLineEdit
    monkeypatch.setattr(CustomerForecastDialog, "_select_columns", lambda *args: tuple(range(11)))
    application()
    customer = SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente", cliente_email="c@example.org")
    dialog = CustomerForecastDialog(customer, service=FakeService())
    dialog.kind.setCurrentText(kind)
    assert not dialog.preview_button.isEnabled()
    dialog._add_line(dialog._catalog[0], ForecastLot("w", "Principal", "ABC", date(2001, 1, 1), Decimal("1")))
    dialog.table.cellWidget(0, 1).setValue(2)
    dialog._add_line(dialog._catalog[1])
    captured = []
    def inspect_preview(window):
        captured.extend(field.text() for field in window.findChildren(QLineEdit))
        captured.append(window.findChild(QTextEdit).toPlainText())
        return 0

    monkeypatch.setattr(QDialog, "exec", inspect_preview)
    dialog.preview_button.click()
    recipient, subject, body = captured
    assert recipient == customer.cliente_email
    assert kind in subject and kind in body
    for expected in ("ABC", "Caducado", "supera stock", "Precio pendiente", "24,69", "sin reserva"):
        assert expected in body
    assert dialog.table.rowCount() == 2
    dialog.deleteLater()


def test_edited_preview_opens_unsent_text_draft(monkeypatch, tmp_path):
    from email import policy
    from email.parser import BytesParser
    from pathlib import Path
    from PySide6.QtWidgets import QDialog, QLineEdit, QTextEdit, QPushButton
    from app.ui.widgets import customer_forecast_dialog as module

    monkeypatch.setattr(CustomerForecastDialog, "_select_columns", lambda *args: tuple(range(11)))
    application()
    calls = []
    outlook = tmp_path / "olk.exe"
    service = module.RecipeMailService(
        launcher=lambda args, **kwargs: calls.append((args, kwargs)),
        executable_resolver=lambda: outlook, draft_dir=tmp_path,
    )
    monkeypatch.setattr(module, "RecipeMailService", lambda: service)
    errors = []
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: errors.append(args[-1]))
    dialog = CustomerForecastDialog(SimpleNamespace(
        cliente_id="c", cliente_nombre_comercial="Cliente", cliente_email="old@example.org"
    ), service=FakeService())
    dialog._add_line(dialog._catalog[0])

    def edit(window):
        recipient, subject = window.findChildren(QLineEdit)
        body = window.findChild(QTextEdit)
        button = next(b for b in window.findChildren(QPushButton) if "Outlook" in b.text())
        recipient.setText("incorrecto")
        subject.setText("Oferta revisada")
        assert body.find("Producto IREKS")
        assert body.find("Producto")
        body.textCursor().insertText("Precio < 25 €")
        button.click()
        assert errors and not calls and not list(tmp_path.glob("*.eml"))
        recipient.setText("new@example.org")
        button.click()
        assert window.result() == QDialog.DialogCode.Accepted
        return window.result()

    monkeypatch.setattr(QDialog, "exec", edit)
    dialog.preview_button.click()
    (args, options), = calls
    assert args[0] == str(outlook) and options == {"shell": False}
    message = BytesParser(policy=policy.default).parsebytes(Path(args[1]).read_bytes())
    assert message["X-Unsent"] == "1"
    assert message["To"] == "new@example.org"
    assert message["Subject"] == "Oferta revisada"
    assert "Precio < 25 €" in message.get_body(("plain",)).get_content()
    html = message.get_body(("html",)).get_content()
    assert "<table" in html and html.count("<tr") == 2 and "Producto IREKS" in html
    assert "Precio &lt; 25 €" in message.get_body(("html",)).get_content()
    assert not list(message.iter_attachments())
    dialog.deleteLater()


def test_forecast_product_columns_and_distributor_reference():
    from PySide6.QtCore import Qt
    from app.models import ReferenciaDistribuidor

    application()
    engine = create_engine("sqlite://", poolclass=StaticPool)
    SQLModel.metadata.create_all(engine)
    customer = SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente", distribuidor_id="d")
    with Session(engine) as session:
        session.add_all([
            Cliente(cliente_id="c", distribuidor_id="d"),
            IngredienteIreks(articulo_id="a", articulo_descripcion="Mezcla", articulo_referencia="REF",
                             articulo_envase_cantidad=2, articulo_envase_peso=5),
            ReferenciaDistribuidor(articulo_id="a", distribuidor_id="d", articulo_referencia_distribuidor="001"),
            ReferenciaDistribuidor(articulo_id="a", distribuidor_id="x", articulo_referencia_distribuidor="999"),
            TarifaPrecioIreks(articulo_id="a", tarifa_ano=date.today().year, precio_distribuidor=25),
        ])
        session.commit()
    dialog = CustomerForecastDialog(customer, service=CustomerForecastService(engine))
    dialog._add_line(dialog._catalog[0], ForecastLot("w", "Principal", "L1", None, Decimal("12")))
    table = dialog.table
    columns = [table.horizontalHeader().logicalIndex(i) for i in range(table.columnCount())]
    assert [table.item(0, c).text() if table.item(0, c) else table.cellWidget(0, c).text()
            for c in columns[:6]] == ["001", "Mezcla · 10 kg", "L1", "1", "2,50", "25,0"]
    assert table.item(0, 8).text() == "12"
    for c in (2, 10, 8):
        assert table.item(0, c).textAlignment() & Qt.AlignmentFlag.AlignRight
    assert table.isColumnHidden(3)
    dialog.show()
    for width in (dialog.width(), 1100):
        dialog.resize(width, 640)
        application().processEvents()
        assert table.horizontalScrollBar().maximum() == 0
        assert table.columnWidth(0) >= 80
    dialog.hide()
    dialog.deleteLater()


def test_choose_columns_for_mail_and_excel(monkeypatch, tmp_path):
    from openpyxl import load_workbook
    from PySide6.QtWidgets import QCheckBox, QDialog, QFileDialog, QTextEdit, QPushButton
    application()
    dialog = CustomerForecastDialog(SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente"), service=FakeService())
    dialog._add_line(ForecastProduct("REF", Decimal("120"), name="Mezcla · 10 kg", distributor_code="007"))
    previews = []
    def choose(window):
        checks = window.findChildren(QCheckBox)
        if checks:
            for check in checks:
                check.setChecked(False)
            confirm = next(b for b in window.findChildren(QPushButton) if b.text() == "Continuar")
            assert not confirm.isEnabled()
            for check in checks:
                check.setChecked(check.text() in ("Cód. distribuidor", "Producto IREKS"))
            confirm.click()
            return window.result()
        previews.append(window.findChild(QTextEdit).toPlainText())
        return QDialog.DialogCode.Rejected

    monkeypatch.setattr(QDialog, "exec", choose)
    dialog.preview_button.click()
    assert "007" in previews[0] and "Mezcla · 10 kg" in previews[0]
    assert "120" not in previews[0] and "Total" not in previews[0] and "Lote" not in previews[0]
    path = tmp_path / "selected.xlsx"
    monkeypatch.setattr(QFileDialog, "getSaveFileName", lambda *args: (str(path), ""))
    monkeypatch.setattr(QMessageBox, "information", lambda *args: None)
    dialog.excel_button.click()
    wb = load_workbook(path)
    assert wb.active.max_column == 2
    assert list(wb.active.values)[3] == ("007", "Mezcla · 10 kg")
    assert wb.active.auto_filter.ref == "A3:B4"
    assert wb.active.max_row == 5
    wb.close()
    monkeypatch.setattr(QDialog, "exec", lambda window: QDialog.DialogCode.Rejected)
    monkeypatch.setattr(QFileDialog, "getSaveFileName", lambda *args: pytest.fail("cancelled"))
    dialog.excel_button.click()
    dialog.deleteLater()


def test_saved_versions_survive_reopening_and_history_follows_customer(tmp_path, monkeypatch):
    from PySide6.QtWidgets import QDialog
    from sqlmodel import create_engine
    application()
    url = "sqlite:///" + (tmp_path / "history.db").as_posix()
    engine = create_engine(url)
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([Cliente(cliente_id="a", cliente_codigo=1), Cliente(cliente_id="b", cliente_codigo=2)])
        session.commit()
    customer = SimpleNamespace(cliente_id="a", cliente_nombre_comercial="Cliente")
    dialog = CustomerForecastDialog(customer, service=CustomerForecastService(engine))
    assert not dialog.save_button.isEnabled()
    dialog._add_line(ForecastProduct("Mezcla", Decimal("12.50")), ForecastLot(
        "w", "Principal", "L123", date(2030, 1, 1), Decimal("10")))
    dialog.save_button.click()
    assert not dialog.save_button.isEnabled()
    dialog.kind.setCurrentText("Presupuesto")
    dialog.table.cellWidget(0, 1).setValue(3)
    dialog.save_button.click()
    assert not dialog.save_button.isEnabled()
    dialog.reject()
    engine.dispose()

    monkeypatch.setattr(CustomersPage, "reload", lambda self: None)
    page = CustomersPage()
    tab = page.forecast_history
    tab.service = CustomerForecastService(create_engine(url))
    monkeypatch.setattr(page, "_selected_row", lambda: customer)
    page.customer_tabs.setCurrentWidget(tab)
    assert tab.table.rowCount() == 2
    assert tab.table.item(0, 1).text() == "Presupuesto"
    assert "37,50" in tab.table.item(0, 4).text()
    assert tab.table.item(1, 1).text() == "Previsión"
    assert "12,50" in tab.table.item(1, 4).text()
    from PySide6.QtWidgets import QFileDialog, QTextEdit
    from openpyxl import load_workbook
    path = tmp_path / "version.xlsx"
    monkeypatch.setattr(QFileDialog, "getSaveFileName", lambda *args: (str(path), ""))
    monkeypatch.setattr(QMessageBox, "information", lambda *args: None)
    previews = []

    def inspect(window):
        if not isinstance(window, CustomerForecastDialog):
            previews.append(window.findChild(QTextEdit).toPlainText())
            return 0
        assert not window.save_button.isEnabled()
        assert window.table.item(0, 7).text() == "L123"
        assert window.table.cellWidget(0, 5).date() == QDate(2030, 1, 1)
        assert window.table.item(0, 2).text() == "12,50"
        window.table.cellWidget(0, 1).setValue(4)
        assert window.save_button.text() == "Guardar nueva versión"
        window.save_button.click()
        assert not window.save_button.isEnabled()
        window._select_columns = lambda destination: (0, 1, 2, 3, 4, 6)
        window.preview_button.click()
        window.excel_button.click()
        return 0

    monkeypatch.setattr(QDialog, "exec", inspect)
    assert tab.message.isHidden()
    tab.table.selectRow(1)
    tab.edit_button.click()
    assert len(previews) == 1 and "50,00" in previews[0] and "L123" in previews[0]
    workbook = load_workbook(path)
    assert workbook.active["E4"].value == 50
    workbook.close()
    assert tab.table.rowCount() == 3
    assert "50,00" in tab.table.item(0, 4).text()
    assert "12,50" in tab.table.item(2, 4).text()
    tab.load_customer(SimpleNamespace(cliente_id="b"))
    assert tab.table.rowCount() == 0
    assert "no tiene" in tab.message.text()
    tab.service.engine.dispose()
    page.close()
    page.deleteLater()
    dialog.deleteLater()


def test_restore_legacy_snapshot_without_lot_or_rate():
    from app.services.customer_forecast_service import restore_forecast_lines
    from app.services.customer_forecast_export_service import COLUMNS, OUTPUT_ORDER
    snapshot = {
        "headers": [COLUMNS[c] for c in OUTPUT_ORDER] + ["Fecha de consulta"],
        "rows": [["—", "Mezcla", "Sin confirmar", "2", "Pendiente", "Pendiente", "Pendiente",
                  "Pendiente", "01/05/2031", "Pendiente", "Fechas pendientes", "—"]],
    }
    (product, lot, quantity, delivery, expiry), = restore_forecast_lines(snapshot)
    assert product.price is None and product.price_kg is None
    assert lot is None and quantity == 2 and delivery is None and expiry == date(2031, 5, 1)


def test_refresh_history_copy_and_prepare_mail(monkeypatch):
    from PySide6.QtWidgets import QDialog, QComboBox, QTextEdit
    application()
    engine = create_engine("sqlite://", poolclass=StaticPool)
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(Cliente(cliente_id="a"))
        session.commit()
    service = CustomerForecastService(engine)
    customer = SimpleNamespace(cliente_id="a", cliente_nombre_comercial="Cliente")
    editor = CustomerForecastDialog(customer, service=service)
    assert editor.refresh_button.isHidden()
    editor._add_line(ForecastProduct("Mix", Decimal("15"), "p"),
                     ForecastLot("w", "Principal", "L1", date(2032, 1, 1), Decimal("10")))
    editor.table.cellWidget(0, 1).setValue(3)
    editor.table.cellWidget(0, 4).setDate(QDate(2030, 5, 2))
    editor._save()
    original = service.history("a")[0].contenido
    import json
    copy = CustomerForecastDialog(customer, service=service)
    copy.restore(json.loads(original))
    assert not copy.refresh_button.isHidden()
    assert "correo" in copy.preview_button.text()
    lots = [ForecastLot("w", "Principal", "L1", date(2033, 1, 1), Decimal("8")),
            ForecastLot("w", "Principal", "L2", date(2034, 1, 1), Decimal("6"))]
    monkeypatch.setattr(service, "lots", lambda article: lots)
    monkeypatch.setattr(QDialog, "exec", lambda window: QDialog.DialogCode.Rejected)
    copy.refresh_button.click()
    assert not copy.save_button.isEnabled()
    assert copy.table.item(0, 8).text() == "10"
    previews = []
    def choose(window):
        combo = window.findChild(QComboBox)
        if combo:
            assert combo.currentData().lot == "L1"
            combo.setCurrentIndex(2)
        else:
            previews.append(window.findChild(QTextEdit).toPlainText())
        return QDialog.DialogCode.Accepted
    monkeypatch.setattr(QDialog, "exec", choose)
    copy.refresh_button.click()
    assert copy.table.item(0, 8).text() == "6"
    assert copy.table.cellWidget(0, 5).date() == QDate(2034, 1, 1)
    assert copy.table.cellWidget(0, 4).date() == QDate(2030, 5, 2)
    assert copy.table.cellWidget(0, 1).value() == 3
    assert "45,00" in copy.total.text()
    copy._select_columns = lambda destination: (0, 1, 6, 10)
    copy.preview_button.click()
    assert "L2" in previews[0] and "01/01/2034" in previews[0] and "6 env." in previews[0]
    assert len(service.history("a")) == 1
    copy.save_button.click()
    latest, first = service.history("a")
    assert first.contenido == original and "L2" in latest.contenido
    lots.clear()
    monkeypatch.setattr(QDialog, "exec", lambda window: QDialog.DialogCode.Accepted)
    copy.refresh_button.click()
    assert copy.table.item(0, 7).text() == "Sin confirmar"
    assert copy.table.item(0, 8).text() == "—"
    assert copy.table.cellWidget(0, 5).text() == "Pendiente"
    copy.deleteLater()
    editor.deleteLater()


@pytest.mark.parametrize("customer_type,tariff,expected", [
    ("directo", "IREKS", Decimal("20")),
    ("indirecto", "Distribuidor", Decimal("30")),
])
def test_current_prices_on_history_copy(monkeypatch, customer_type, tariff, expected):
    import json
    application()
    year = date.today().year
    engine = create_engine("sqlite://", poolclass=StaticPool)
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([
            Cliente(cliente_id="c", cliente_tipo=customer_type),
            IngredienteIreks(articulo_id="p", articulo_descripcion="Mix", articulo_envase_peso_total=10),
            TarifaPrecioIreks(articulo_id="p", tarifa_ano=year, precio_fabricante=20, precio_distribuidor=30),
        ])
        session.commit()
    service = CustomerForecastService(engine)
    customer = SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente")
    original = CustomerForecastDialog(customer, service=service)
    assert original.price_button.isHidden()
    original.year.setValue(year - 1)
    original.tariff_name = "Distribuidor" if tariff == "IREKS" else "IREKS"
    original._add_line(ForecastProduct("Mix", Decimal("12"), "p"),
                       ForecastLot("w", "Principal", "L1", date(2035, 1, 1), Decimal("10")))
    original.table.cellWidget(0, 1).setValue(3)
    original._add_line(ForecastProduct("Sin tarifa", Decimal("8"), "missing"))
    original._save()
    saved = service.history("c")[0].contenido
    dialog = CustomerForecastDialog(customer, service=service)
    dialog.restore(json.loads(saved))
    assert not dialog.price_button.isHidden()
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.No)
    dialog.price_button.click()
    assert dialog.year.value() == year - 1 and not dialog.save_button.isEnabled()
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    dialog.price_button.click()
    assert dialog.year.value() == year and dialog.tariff_name == tariff
    rows = dialog._output_rows()
    assert rows[0][1:5] == ["L1", 3, expected, expected * 3]
    assert rows[0][9:] == [expected / 10, Decimal("10")]
    assert rows[1][3] is None and "Incompleto" in dialog.total.text()
    assert len(service.history("c")) == 1
    dialog.save_button.click()
    latest, previous = service.history("c")
    assert previous.contenido == saved and latest.tarifa == f"{tariff} · {year}"
    original.deleteLater()
    dialog.deleteLater()


def test_customer_order_conversion_and_scoped_history_deletion(monkeypatch):
    import json
    from app.ui.widgets.customer_forecast_dialog import ForecastHistoryTab
    from app.models import Pedido

    application()
    engine = create_engine("sqlite://", poolclass=StaticPool)
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        session.add(Cliente(cliente_id="c"))
        session.commit()
    service = CustomerForecastService(engine)
    customer = SimpleNamespace(cliente_id="c", cliente_nombre_comercial="Cliente")
    dialog = CustomerForecastDialog(customer, service=service)
    assert not dialog.order_button.isEnabled()
    dialog._add_line(ForecastProduct("Pan", Decimal("10"), "p"))
    dialog.save_button.click()
    dialog.table.cellWidget(0, 1).setValue(3)
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.No)
    dialog.order_button.click()
    assert len(service.history("c")) == 1
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    dialog.order_button.click()
    order, forecast = service.history("c")
    assert order.tipo == "Pedido" and "30,00" in order.total
    assert forecast.tipo == "Previsión" and "10,00" in forecast.total
    with Session(engine) as session:
        assert not session.exec(select(Pedido)).all()
    reopened = CustomerForecastDialog(customer, service=service)
    reopened.restore(json.loads(order.contenido))
    assert reopened.kind.currentText() == "Pedido" and reopened.order_button.isHidden()
    with pytest.raises(ValueError):
        service.delete_version("other", order.id)
    tab = ForecastHistoryTab()
    tab.service = service
    tab.load_customer(customer)
    tab.table.selectRow(0)
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.No)
    tab.delete_button.click()
    assert tab.table.rowCount() == 2
    monkeypatch.setattr(QMessageBox, "question", lambda *args: QMessageBox.StandardButton.Yes)
    tab.delete_button.click()
    assert tab.table.rowCount() == 1
    assert [r.id for r in service.history("c")] == [forecast.id]
    for widget in (dialog, reopened, tab):
        widget.deleteLater()

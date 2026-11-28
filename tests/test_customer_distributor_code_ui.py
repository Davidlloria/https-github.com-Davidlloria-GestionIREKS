import os
from types import SimpleNamespace

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest
from PySide6.QtCore import Qt
from PySide6.QtWidgets import QApplication, QMessageBox, QTableWidgetItem

from app.ui.widgets.customers_page import CustomersPage


@pytest.fixture
def editor(monkeypatch):
    application = QApplication.instance() or QApplication([])
    monkeypatch.setattr(CustomersPage, "reload", lambda self: None)
    page = CustomersPage()
    row = SimpleNamespace(cliente_id="one", cliente_codigo=123,
                          cliente_codigo_distribuidor="0010")
    monkeypatch.setattr(page, "_selected_row", lambda: row)
    monkeypatch.setattr(page, "_list", lambda term: [row])
    saves, warnings = [], []
    monkeypatch.setattr(page, "_update", lambda *args: saves.append(args))
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: warnings.append(args[-1]))
    page.table.setRowCount(1)
    item = QTableWidgetItem("0010")
    item.setData(Qt.ItemDataRole.UserRole, "one")
    page.table.setItem(0, 0, item)
    page.detail_codigo.setText("0010")
    yield page, row, saves, warnings
    page._autosave_timer.stop()
    page.close()
    page.deleteLater()
    application.processEvents()


def test_editing_finished_saves_only_distributor_code(editor):
    page, row, saves, warnings = editor
    assert not page.detail_codigo.isReadOnly()
    page.detail_codigo.setText("  00042  ")
    page.detail_codigo.editingFinished.emit()
    assert saves == [("one", {"cliente_codigo_distribuidor": "00042"})]
    assert row.cliente_codigo == 123
    assert row.cliente_codigo_distribuidor == "00042"
    assert page.detail_codigo.text() == "00042"
    assert page.table.item(0, 0).text() == "00042"
    assert not page._autosave_timer.isActive()
    assert not warnings
    page.detail_codigo.editingFinished.emit()
    assert len(saves) == 1


def test_duplicate_outside_visible_rows_is_rejected(editor, monkeypatch):
    page, row, saves, warnings = editor
    hidden = SimpleNamespace(cliente_id="two", cliente_codigo_distribuidor=" AbC ")
    page.rows = [row]
    queried = []
    monkeypatch.setattr(page, "_list", lambda term: queried.append(term) or [row, hidden])
    monkeypatch.setattr(page, "_customer_merge_row_label", lambda customer: "Cliente oculto")
    page.detail_codigo.setText("abc")
    page.detail_codigo.editingFinished.emit()
    assert queried == [""]
    assert not saves
    assert "Cliente oculto" in warnings[0]
    assert page.detail_codigo.text() == "0010"
    assert row.cliente_codigo_distribuidor == "0010"


def test_save_failure_restores_previous_code(editor, monkeypatch):
    page, row, saves, warnings = editor
    def fail(*args):
        raise RuntimeError("database unavailable")
    monkeypatch.setattr(page, "_update", fail)
    page.detail_codigo.setText("42")
    page.detail_codigo.editingFinished.emit()
    assert page.detail_codigo.text() == "0010"
    assert row.cliente_codigo_distribuidor == "0010"
    assert "database unavailable" in warnings[0]


def test_empty_code_is_allowed(editor):
    page, row, saves, warnings = editor
    page.detail_codigo.clear()
    page.detail_codigo.editingFinished.emit()
    assert saves == [("one", {"cliente_codigo_distribuidor": ""})]
    assert not warnings


def test_loading_details_does_not_save(editor):
    page, row, saves, warnings = editor
    page._is_loading_details = True
    page.detail_codigo.setText("42")
    page.detail_codigo.editingFinished.emit()
    assert not saves

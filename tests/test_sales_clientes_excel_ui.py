import os
from types import SimpleNamespace

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from openpyxl import load_workbook
from PySide6.QtCore import Qt
from PySide6.QtWidgets import QApplication

from app.ui.widgets import sales_page as module


def test_clientes_excel_exports_the_screen_in_its_current_order(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    for method in ("reload", "reload_igsa", "reload_clientes"):
        monkeypatch.setattr(module.SalesPage, method, lambda self: None)
    filtered_exports = []
    monkeypatch.setattr(module.SalesPage, "_export_sales_excel", lambda self: filtered_exports.append(True))
    monkeypatch.setattr(module.SalesPage, "_current_year_clientes", lambda self: 2026)
    monkeypatch.setattr(module.ReportExportService, "PREFERENCES_PATH", tmp_path / "preferences.json")
    target = tmp_path / "ventas"
    monkeypatch.setattr(module.ReportExportService, "default_path", lambda *args, **kwargs: target)
    save_prompts = []
    monkeypatch.setattr(module.QFileDialog, "getSaveFileName", lambda *args, **kwargs: (save_prompts.append(True) or str(target), ""))
    monkeypatch.setattr(module.QMessageBox, "information", lambda *args: None)
    warnings = []
    monkeypatch.setattr(module.QMessageBox, "warning", lambda *args: warnings.append(args[-1]))

    page = module.SalesPage()
    page.sales_tabs.setCurrentIndex(2)
    direct, filtered = page.sales_excel_btn_clientes.menu().actions()
    assert direct.text() == "Exportar listado en pantalla"
    assert filtered.text() == "Exportar con filtros…"
    direct.trigger()
    assert warnings and not save_prompts

    def sales_row(code, name, current_kg):
        return SimpleNamespace(
            articulo_id=code, codigo=code, nombre=name,
            kg_prev=10, kg_curr=current_kg, euros_prev=40, euros_curr=48,
            delta_kg=current_kg - 10, delta_kg_pct=(current_kg - 10) * 10,
            delta_euros=8, delta_euros_pct=20,
        )

    page._fill_sales_clientes([sales_row("001", "Pan", 12.5), sales_row("002", "=1+1", 16)], 2026)
    page.sales_table_clientes.sortItems(5, Qt.SortOrder.DescendingOrder)
    direct.trigger()
    assert save_prompts == [True]
    assert not filtered_exports
    workbook = load_workbook(target.with_suffix(".xlsx"))
    try:
        sheet = workbook["Ventas clientes"]
        assert [sheet[key].value for key in ("C2", "F2", "H2")] == ["Kilos 2025", "Kilos 2026", "Ventas 2026"]
        assert [sheet[key].value for key in ("A3", "A4", "A5")] == ["002", "001", "TOTAL"]
        assert sheet["B3"].value == "=1+1" and sheet["B3"].data_type == "s"
        assert sheet["D4"].value is None
        assert sheet["F4"].value == 12.5
        assert sheet["J4"].value == 0.25 and sheet["J4"].number_format == "0.00%"
        assert sheet["H5"].value == 96 and "€" in sheet["H5"].number_format
    finally:
        workbook.close()

    filtered.trigger()
    assert filtered_exports == [True]
    page.close()

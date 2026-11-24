from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication

from app.ui.widgets.ingredients_page import IngredientsStdArticlesTab
from app.viewmodels.ingredient_viewmodel import MateriaPrimaListItem


def test_raw_material_search_reuses_rows_and_keeps_selection_aligned_after_sort(monkeypatch):
    app = QApplication.instance() or QApplication([])

    def article(id_, reference, name, provider, active):
        return MateriaPrimaListItem(
            id_, reference, name, "", provider, "", "", "", "", "Saco", 25, "kg", 50, 2, active,
        )

    articles = [
        article("1", "C3", "Azúcar", "Proveedor Norte", True),
        article("2", "A1", "Harina integral", "Proveedor Sur", True),
        article("3", "B2", "Harina de centeno", "Proveedor Norte", False),
    ]
    loads = []

    def load(page, *args):
        scope = page._active_filter_value()
        loads.append(scope)
        return [item for item in articles if scope == "all" or item.activo == (scope == "active")]

    monkeypatch.setattr(IngredientsStdArticlesTab, "_list", load)
    page = IngredientsStdArticlesTab()
    table = page.table

    def visible_names():
        return [table.item(row, 2).text() for row in range(table.rowCount()) if not table.isRowHidden(row)]

    table.selectRow(0)
    checkbox_container = table.cellWidget(1, 0)
    page.search_input.setText("Harina")
    QTest.qWait(250)
    assert visible_names() == ["Harina integral", "Harina de centeno"]
    assert table.cellWidget(1, 0) is checkbox_container
    assert page._selected_row() is None
    assert loads == ["all"]

    page._on_header_clicked(2)
    assert visible_names() == ["Harina de centeno", "Harina integral"]
    table.selectRow(1)
    assert page._selected_row() is articles[2]

    page.search_input.setText("Proveedor Norte")
    QTest.qWait(250)
    assert visible_names() == ["Azúcar", "Harina de centeno"]
    page.search_input.clear()
    QTest.qWait(250)
    assert visible_names() == ["Azúcar", "Harina de centeno", "Harina integral"]
    assert loads == ["all"]

    page.active_filter.setCurrentIndex(page.active_filter.findData("inactive"))
    assert visible_names() == ["Harina de centeno"]
    assert loads == ["all", "inactive"]
    page.close()
    app.processEvents()

import os
os.environ.setdefault("QT_QPA_PLATFORM", "windows")
import json
from pathlib import Path
import pytest
from PySide6.QtGui import QContextMenuEvent, QIcon
from PySide6.QtCore import Qt
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication, QInputDialog, QMenu, QMessageBox, QWidget
from app.repositories.recipe_repository import CustomerRecipePrice
from app.ui.widgets.recipes_page import RecipesPage
from app.models import Receta, RecetaLinea
from app.viewmodels import IngredientChoice


def test_customer_recipe_list_keeps_loaded_recipe_selected_after_refresh(monkeypatch):
    from app.repositories.recipe_repository import RecipeAggregate

    app = QApplication.instance() or QApplication([])
    monkeypatch.setattr(RecipesPage, "_load_customers", lambda self: None)
    monkeypatch.setattr(RecipesPage, "_flush_autosave", lambda self: None)
    recipes = [Receta(id=12, nombre="Primera", cliente_id="c1"), Receta(id=34, nombre="Segunda", cliente_id="c1")]
    monkeypatch.setattr("app.services.recipe_service.RecipeService.list_recipes", lambda self, **kwargs: recipes)
    monkeypatch.setattr("app.services.recipe_service.RecipeService.get_recipe",
                        lambda self, recipe_id, **kwargs: RecipeAggregate(next(r for r in recipes if r.id == recipe_id), []))
    page = RecipesPage()
    try:
        page.recipe_tabs.setCurrentIndex(1)
        table = page.customer_recipe_table
        table.sortItems(1, Qt.SortOrder.AscendingOrder)
        page.show()
        app.processEvents()
        QTest.mouseClick(table.viewport(), Qt.MouseButton.LeftButton,
                         pos=table.visualItemRect(table.item(0, 1)).center())
        assert page.current_recipe_id == 12

        # A refresh must follow the formula's identity when its row moves.
        recipes[0].nombre = "Última"
        recipes.reverse()
        page._reload_recipe_list()
        assert table.currentRow() == 1
        selected = table.selectionModel().selectedRows()
        assert len(selected) == 1
        assert selected[0].data(Qt.ItemDataRole.UserRole) == page.current_recipe_id

        recipes.pop()
        page._reload_recipe_list()
        assert not table.selectionModel().selectedRows()
        assert table.currentRow() == -1
    finally:
        page.close()


def test_opening_customer_recipes_keeps_order_and_only_saves_pending_edits(monkeypatch):
    from app.repositories.recipe_repository import RecipeAggregate
    from app.services.recipe_active_flow_service import RecipeActiveFlowResult

    app = QApplication.instance() or QApplication([])
    recipes = [Receta(id=i, nombre="Pan", cliente_id="c1") for i in (12, 34, 56)]
    monkeypatch.setattr(RecipesPage, "_load_customers", lambda self: None)
    monkeypatch.setattr("app.services.recipe_service.RecipeService.list_recipes", lambda self, **kwargs: recipes)
    monkeypatch.setattr("app.services.recipe_service.RecipeService.get_recipe",
                        lambda self, recipe_id, **kwargs: RecipeAggregate(next(r for r in recipes if r.id == recipe_id), []))
    page = RecipesPage()
    writes = []

    def save(payload, lines, **kwargs):
        recipe = next(r for r in recipes if r.id == payload.recipe_id)
        writes.append((recipe.id, payload.observaciones))
        recipes.remove(recipe)
        recipes.insert(0, recipe)
        return RecipeActiveFlowResult(status="saved", receta=recipe, saved_recipe_id=recipe.id)

    monkeypatch.setattr(page.recipe_active_flow_service, "autosave_recipe", save)
    try:
        page.recipe_tabs.setCurrentIndex(1)
        page.cliente_combo.addItem("Cliente de prueba", "c1")
        table = page.customer_recipe_table
        table.sortItems(1, Qt.SortOrder.AscendingOrder)
        page.show()
        app.processEvents()

        def listed_ids():
            return [table.item(row, 0).data(Qt.ItemDataRole.UserRole) for row in range(table.rowCount())]

        def click(row):
            QTest.mouseClick(table.viewport(), Qt.MouseButton.LeftButton,
                             pos=table.visualItemRect(table.item(row, 1)).center())

        original = listed_ids()
        click(0)
        click(1)
        assert page.current_recipe_id == original[1]
        assert writes == []
        assert listed_ids() == original

        page.observaciones_input.setPlainText("Observación pendiente")
        click(2)
        assert writes == [(original[1], "Observación pendiente")]
        assert page.current_recipe_id == original[2]
        assert listed_ids() == original
        assert table.currentRow() == 2
    finally:
        page.close()


@pytest.fixture
def page(monkeypatch):
    app = QApplication.instance() or QApplication([])
    for name in ("_load_customers", "_reload_recipe_list", "_new_recipe", "_schedule_autosave"):
        monkeypatch.setattr(RecipesPage, name, lambda self: None)
    widget = RecipesPage()
    widget._refresh_process_controls(["Masa final", "Frutas"])
    widget.active_process_combo.setCurrentText("Frutas")
    yield widget
    widget.close()


@pytest.mark.parametrize(("original", "target", "before", "after"), [
    ("Levadura fresca", "instant", 30, 10),
    ("Levadura liofilizada", "fresh", 10, 30),
])
def test_yeast_selector_previews_conversion_without_changing_water(page, monkeypatch, original, target, before, after):
    from app.services.recipe_calculation_service import RecipeCalculationService

    monkeypatch.setattr(page.recipe_service, "search_ingredients", lambda term: [])
    monkeypatch.setattr(page.recipe_service, "calculate",
                        lambda recipe, lines, **kwargs: RecipeCalculationService().calculate(recipe, lines))
    water = RecetaLinea(receta_id=0, nombre_mostrado="Agua", es_liquido=True, cantidad_base_g=625)
    baking_powder = RecetaLinea(receta_id=0, nombre_mostrado="Levadura química", cantidad_base_g=5)
    page._render_lines([water, baking_powder])
    assert page.yeast_type_combo.isHidden()

    yeast = RecetaLinea(receta_id=0, nombre_mostrado=original, cantidad_base_g=before,
                       precio_kg_snapshot=4.5, proceso_nombre="Frutas", notas="Al final")
    page._render_lines([water, baking_powder, yeast])
    assert not page.yeast_type_combo.isHidden()
    original_type = page.yeast_type_combo.currentData()
    summaries = []

    def confirm(*args):
        summaries.append(args[2])
        assert page._line_from_row(2).cantidad_base_g == before
        return QMessageBox.StandardButton.Cancel if len(summaries) == 1 else QMessageBox.StandardButton.Yes

    monkeypatch.setattr(QMessageBox, "question", confirm)
    combo = page.yeast_type_combo
    combo.activated.emit(combo.findData(target))
    assert combo.currentData() == original_type
    assert page._line_from_row(2).cantidad_base_g == before

    combo.activated.emit(combo.findData(target))
    assert f"{before},00 g" in summaries[-1] and f"{after},00 g" in summaries[-1]
    assert combo.currentData() == target
    result = page._line_from_row(2)
    assert result.cantidad_base_g == after
    assert result.proceso_nombre == "Frutas" and result.notas == "Al final"
    assert result.precio_kg_snapshot == 0
    assert page._line_from_row(0).cantidad_base_g == 625
    assert page._line_from_row(1).cantidad_base_g == 5


def test_recalculate_displays_formula_flour_percentages_across_processes(page, monkeypatch):
    from app.services.recipe_calculation_service import RecipeCalculationService

    monkeypatch.setattr(
        page.recipe_service, "calculate",
        lambda recipe, lines, **kwargs: RecipeCalculationService().calculate(recipe, lines),
    )
    page._render_lines([
        RecetaLinea(receta_id=0, orden=1, nombre_mostrado="Trigo", es_harina=True, cantidad_base_g=600, proceso_nombre="Frutas"),
        RecetaLinea(receta_id=0, orden=2, nombre_mostrado="Centeno", es_harina=True, cantidad_base_g=400, proceso_nombre="Masa final"),
    ])
    page._recalculate()
    assert page.lines_table.item(0, page.COL_PCT).text() == "60,00 %"
    assert page.lines_table.item(1, page.COL_PCT).text() == "40,00 %"


@pytest.mark.parametrize("source_row", [0, 1])
def test_escandallo_price_survives_refresh_and_save(page, monkeypatch, source_row):
    from sqlmodel import SQLModel, Session, create_engine
    from app.models import Receta
    from app.repositories.recipe_repository import RecipeRepository
    from app.services.recipe_calculation_service import RecipeCalculationService

    monkeypatch.setattr(page.recipe_service, "std_prices_by_code", lambda: {})
    monkeypatch.setattr(
        page.recipe_service, "calculate",
        lambda recipe, lines, **kwargs: RecipeCalculationService().calculate(recipe, lines),
    )
    page._render_lines([
        RecetaLinea(receta_id=0, orden=1, nombre_mostrado="Harina de trigo Media Fuerza", es_harina=True, cantidad_base_g=1000),
        RecetaLinea(receta_id=0, orden=2, nombre_mostrado="Otra harina", es_harina=True, cantidad_base_g=500),
    ])
    page.active_process_combo.setCurrentText("Masa final")
    saves = []
    monkeypatch.setattr(page, "_schedule_autosave", lambda: saves.append(True))
    page.escandallo_table.item(source_row, page.ESC_COL_EUR_KG).setText("1,25")
    assert page._build_lines()[source_row].precio_kg_snapshot == 1.25
    assert saves
    page._refresh_escandallo_table()
    assert page.escandallo_table.item(source_row, page.ESC_COL_EUR_KG).text() == "1,25 €"

    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    try:
        with Session(engine) as session:
            repo = RecipeRepository()
            saved = repo.save(session, Receta(nombre="Precio de prueba", codigo_receta="TEST-PRECIO"), page._build_lines())
            loaded = repo.get(session, saved.receta.id)
            page._render_lines(loaded.lineas)
        assert page._build_lines()[source_row].precio_kg_snapshot == 1.25
        assert page.escandallo_table.item(source_row, page.ESC_COL_EUR_KG).text() == "1,25 €"
    finally:
        engine.dispose()


def test_main_process_selector_updates_escandallo_rows_and_totals(page, monkeypatch):
    monkeypatch.setattr(page.recipe_service, "std_prices_by_code", lambda: {})
    page._render_lines([
        RecetaLinea(receta_id=0, nombre_mostrado="Harina", cantidad_base_g=1000, precio_kg_snapshot=2),
        RecetaLinea(receta_id=0, nombre_mostrado="Pasas", proceso_nombre="Frutas", cantidad_base_g=500,
                    precio_kg_snapshot=4.5),
    ])
    page.editor_tabs.setCurrentIndex(1)
    page.show()
    assert page.active_process_combo.isVisible() and page.active_process_combo.isEnabled()
    assert not hasattr(page, "escandallo_process_combo")

    def visible_cost():
        return (
            page.escandallo_table.item(0, page.ESC_COL_INGREDIENTE).text(),
            page.escandallo_totals_table.item(0, page.ESC_COL_EUR_LINEA + page.ESC_TOTALS_OFFSET).text(),
        )

    assert visible_cost() == ("Pasas", "2,25 €")
    page.active_process_combo.setCurrentText("Masa final")
    assert visible_cost() == ("Harina", "2,00 €")


def test_escandallo_piece_weights_support_auto_and_saved_manual_baking_loss(page, monkeypatch):
    from types import SimpleNamespace

    from app.models import Receta

    monkeypatch.setattr(page.recipe_service, "std_prices_by_code", lambda: {})
    monkeypatch.setattr(page, "_flush_autosave", lambda: None)
    combo = page.total_panel_merma_combo
    flour = RecetaLinea(receta_id=1, nombre_mostrado="Harina", es_harina=True, cantidad_base_g=1000)
    water = RecetaLinea(receta_id=1, nombre_mostrado="Agua", es_liquido=True, cantidad_base_g=600)
    saves = []
    monkeypatch.setattr(page, "_schedule_autosave", lambda: saves.append(True))

    def choose(value):
        index = combo.findData(value)
        assert index >= 0
        combo.setCurrentIndex(index)
        combo.activated.emit(index)

    def enter_weight(grams):
        page.total_panel_peso_pieza_input.setText(str(grams))
        page.total_panel_peso_pieza_input.editingFinished.emit()

    page.editor_tabs.setCurrentIndex(1)
    page.show()
    page.peso_spin.setValue(500)
    page._render_lines([flour])
    assert page.total_panel_peso_terminado_lbl.text() == "—"

    page._render_lines([flour, water])
    assert combo.currentText() == "Auto · 14 %"
    assert page.total_panel_peso_pieza_input.parentWidget() is page.total_panel_peso_terminado_lbl.parentWidget()
    assert page.total_panel_peso_pieza_input.text() == "500,00"
    assert page.total_panel_peso_terminado_lbl.text() == "430,00 g"
    enter_weight(100)
    assert combo.currentText() == "Auto · 19 %"
    assert page.total_panel_peso_terminado_lbl.text() == "81,00 g"
    assert page._build_recipe_payload().merma_pct == 19
    enter_weight(500)
    payload = page._build_recipe_payload()
    assert payload.merma_pct == 14 and payload.escandallo_data[page.BAKING_LOSS_MODE_KEY] == "auto"

    saved_auto = Receta(id=2, nombre="Pan en automático", peso_pieza_g=500, merma_pct=payload.merma_pct,
                       escandallo_detalle_json=json.dumps(payload.escandallo_data))
    monkeypatch.setattr(page.recipe_service, "get_recipe",
                        lambda *args, **kwargs: SimpleNamespace(receta=saved_auto, lineas=[flour, water]))
    page._load_recipe(2)
    assert combo.currentText() == "Auto · 14 %"

    choose(20.0)
    water.cantidad_base_g = 700
    page._render_lines([flour, water])
    assert combo.currentText() == "20 %"
    assert page.total_panel_peso_terminado_lbl.text() == "400,00 g"
    enter_weight(100)
    assert combo.currentText() == "20 %"
    assert page.total_panel_peso_terminado_lbl.text() == "80,00 g"
    enter_weight(500)
    assert page._build_recipe_payload().merma_pct == 20
    assert saves

    choose("auto")
    assert combo.currentText() == "Auto · 16 %"
    assert page.total_panel_peso_terminado_lbl.text() == "420,00 g"
    choose(0.0)
    payload = page._build_recipe_payload()
    assert payload.merma_pct == 0 and payload.escandallo_data[page.BAKING_LOSS_MODE_KEY] == "manual"

    saved = Receta(id=1, nombre="Pan", peso_pieza_g=500, merma_pct=payload.merma_pct,
                   escandallo_detalle_json=json.dumps(payload.escandallo_data))
    monkeypatch.setattr(page.recipe_service, "get_recipe", lambda *args, **kwargs: SimpleNamespace(receta=saved, lineas=[flour, water]))
    page._load_recipe(1)
    assert combo.currentText() == "0 %"
    assert page.total_panel_peso_terminado_lbl.text() == "500,00 g"

    saved.merma_pct = 17.5
    saved.escandallo_detalle_json = ""
    page._load_recipe(1)
    assert combo.currentText() == "17,50 %"
    assert page.total_panel_peso_terminado_lbl.text() == "412,50 g"

    monkeypatch.setattr(QInputDialog, "getDouble", lambda *args: (12.25, True))
    choose("custom")
    assert combo.currentText() == "12,25 %"
    assert page._build_recipe_payload().merma_pct == 12.25


@pytest.mark.parametrize("recipe_tab", [0, 1], ids=["ireks", "clientes"])
@pytest.mark.parametrize("origin, ingredient_id", [("ireks", 42), ("std", 0)])
def test_escandallo_price_menu_applies_only_the_clicked_ingredient(page, monkeypatch, recipe_tab, origin, ingredient_id):
    from datetime import date

    from app.services.recipe_service import CatalogIngredientPrice
    from app.ui.widgets import recipes_page

    monkeypatch.setattr(page.recipe_service, "std_prices_by_code", lambda: {})
    calculate = page.recipe_service.calculate
    monkeypatch.setattr(
        page.recipe_service, "calculate",
        lambda recipe, lines, **kwargs: calculate(recipe, lines),
    )
    page.recipe_tabs.blockSignals(True)
    page.recipe_tabs.setCurrentIndex(recipe_tab)
    page.recipe_tabs.blockSignals(False)
    code = "P42" if origin == "ireks" else ""
    page._render_lines([
        RecetaLinea(receta_id=0, nombre_mostrado="Otro proceso", cantidad_base_g=100, precio_kg_snapshot=1),
        RecetaLinea(receta_id=0, nombre_mostrado="Mezcla", proceso_nombre="Frutas", cantidad_base_g=1000,
                    tipo_origen=origin, ingrediente_id=ingredient_id, codigo_ingrediente=code),
        RecetaLinea(receta_id=0, nombre_mostrado="Sal", proceso_nombre="Frutas", cantidad_base_g=100),
    ])
    page.editor_tabs.setCurrentIndex(1)
    page.show()
    QApplication.processEvents()
    searches, saves = [], []
    prices = [CustomerRecipePrice(2.345, "Panadería Norte", "Pan de frutas")]
    catalog_prices = []

    def lookup(origin, ingredient_id, code, name):
        searches.append((origin, ingredient_id, code, name))
        return prices

    monkeypatch.setattr(page.recipe_service, "list_customer_ingredient_prices", lookup)
    monkeypatch.setattr(page.recipe_service, "list_catalog_ingredient_prices", lambda code, name: catalog_prices)
    monkeypatch.setattr(page, "_schedule_autosave", lambda: saves.append(True))

    options = []

    class TestMenu(QMenu):
        def exec(self, _position):
            action, = self.actions()
            options.append((action.text(), action.isEnabled()))
            return action if action.isEnabled() else None

    monkeypatch.setattr(recipes_page, "QMenu", TestMenu)
    table = page.escandallo_table

    def right_click(row, column):
        viewport = table.viewport()
        position = table.visualItemRect(table.item(row, column)).center()
        event = QContextMenuEvent(QContextMenuEvent.Reason.Mouse, position, viewport.mapToGlobal(position))
        QApplication.sendEvent(viewport, event)

    right_click(0, page.ESC_COL_INGREDIENTE)
    assert not options
    right_click(0, page.ESC_COL_EUR_KG)
    assert searches == [(origin, ingredient_id, code, "Mezcla")]
    assert options == [("2,345 €/kg · Panadería Norte · Pan de frutas", True)]
    assert [row.precio_kg_snapshot for row in page._build_lines()] == [1, 2.345, 0]
    assert table.item(0, page.ESC_COL_EUR_LINEA).text() == "2,35 €"
    assert saves

    saves.clear()
    prices.clear()
    right_click(0, page.ESC_COL_EUR_KG)
    assert options[-1] == ("Sin precios anteriores", False)
    assert not saves
    assert page._line_from_row(1).precio_kg_snapshot == 2.345

    if origin == "std":
        catalog_prices.append(CatalogIngredientPrice(3.2, date(2026, 11, 24), 1.6, "500 g"))
        right_click(0, page.ESC_COL_EUR_KG)
        assert options[-1] == ("3,20 €/kg · Ficha de materia prima · 24/11/2026", True)
        assert [row.precio_kg_snapshot for row in page._build_lines()] == [1, 3.2, 0]
        assert table.item(0, page.ESC_COL_EUR_LINEA).text() == "3,20 €"
        assert saves

        saves.clear()
        catalog_prices[:] = [CatalogIngredientPrice(None, date(2026, 11, 24), 9, "2 l")]
        monkeypatch.setattr(QInputDialog, "getDouble", lambda *args: (0.0, False))
        right_click(0, page.ESC_COL_EUR_KG)
        assert options[-1] == ("9,00 € por formato · indicar peso · Ficha de materia prima · 24/11/2026", True)
        assert page._line_from_row(1).precio_kg_snapshot == 3.2
        assert not saves

        monkeypatch.setattr(QInputDialog, "getDouble", lambda *args: (1.8, True))
        right_click(0, page.ESC_COL_EUR_KG)
        assert page._line_from_row(1).precio_kg_snapshot == 5
        assert table.item(0, page.ESC_COL_EUR_LINEA).text() == "5,00 €"
        assert saves


def test_empty_process_survives_build_and_ingredient_insertion(page):
    page._render_lines([RecetaLinea(receta_id=0, nombre_mostrado="Harina", proceso_nombre="Masa final", cantidad_base_g=100)])
    page._build_lines()
    assert page._current_active_process() == "Frutas"
    ingredient = IngredientChoice(tipo_origen="std", ingrediente_id=1, codigo="PASAS", nombre="Pasas", familia="", subfamilia="", precio_kg=1, es_harina=False, es_liquido=False)
    page._set_ingredient_row(page._first_empty_line_row(), ingredient)
    assert page._current_active_process() == "Frutas"
    assert next(line for line in page._build_lines() if line.nombre_mostrado == "Pasas").proceso_nombre == "Frutas"


def test_rename_updates_references_and_process_settings(page, monkeypatch):
    page._render_lines([
        RecetaLinea(receta_id=0, nombre_mostrado="Pasas", proceso_nombre="Frutas", cantidad_base_g=100),
        RecetaLinea(receta_id=0, nombre_mostrado="Proceso: Frutas", proceso_nombre="Masa final", tipo_linea="proceso", tipo_origen="process", proceso_origen_nombre="Frutas", cantidad_base_g=100, cantidad_origen_g=100),
    ])
    page.recipe_escandallo_data["proceso::Frutas::peso_pieza"] = "100"
    monkeypatch.setattr(QInputDialog, "getText", lambda *args, **kwargs: ("Fruta macerada", True))
    page._rename_process()
    lines = page._build_lines()
    assert lines[0].proceso_nombre == "Fruta macerada"
    assert lines[1].proceso_origen_nombre == "Fruta macerada"
    assert "Frutas" not in page.recipe_process_names
    assert page.recipe_escandallo_data["proceso::Fruta macerada::peso_pieza"] == "100"


def test_move_ingredient_preserves_quantity_and_order_controls(page):
    page._render_lines([RecetaLinea(receta_id=0, nombre_mostrado="Pasas", proceso_nombre="Frutas", cantidad_base_g=125)])
    page._move_ingredient_to_process(0, "Masa final")
    line = page._build_lines()[0]
    assert line.proceso_nombre == "Masa final" and line.cantidad_base_g == 125
    page.active_process_combo.setCurrentText("Frutas")
    page._reorder_process(-1)
    assert page.recipe_process_names == ["Frutas", "Masa final"]
    page._build_lines()
    assert page.recipe_process_names == ["Frutas", "Masa final"]
    payload = page._build_recipe_payload()
    assert json.loads(payload.elaboracion_data["recipe_process_order"]) == ["Frutas", "Masa final"]


def test_renaming_primary_process_preserves_calculated_mass(page, monkeypatch):
    page._render_lines([RecetaLinea(receta_id=0, nombre_mostrado="Harina", proceso_nombre="Masa final", cantidad_base_g=1000, es_harina=True)])
    page.active_process_combo.setCurrentText("Masa final")
    monkeypatch.setattr(QInputDialog, "getText", lambda *args, **kwargs: ("Stollen terminado", True))
    page._rename_process()
    from app.services.recipe_calculation_service import RecipeCalculationService
    recipe = page._build_recipe_model()
    recipe.masa_final_deseada_g = 0
    recipe.numero_piezas = 0
    result = RecipeCalculationService().calculate(recipe, page._build_lines())
    assert result.receta.masa_total_g == 1000
    assert "Masa final" not in page.recipe_process_names


def test_saved_process_names_and_order_reload_with_empty_process(page, monkeypatch):
    from types import SimpleNamespace
    from app.models import Receta
    recipe = Receta(id=123, nombre="Prueba", parametros_elaboracion_json=json.dumps({"recipe_process_order": json.dumps(["Frutas", "Masa final", "Cobertura"])}))
    monkeypatch.setattr(page.recipe_service, "get_recipe", lambda *args, **kwargs: SimpleNamespace(receta=recipe, lineas=[]))
    page._load_recipe(123)
    assert page.recipe_process_names == ["Frutas", "Masa final", "Cobertura"]


def test_delete_process_removes_ingredients_references_and_settings(page, monkeypatch):
    page._render_lines([
        RecetaLinea(receta_id=0, nombre_mostrado="Harina", proceso_nombre="Masa final", cantidad_base_g=1000),
        RecetaLinea(receta_id=0, nombre_mostrado="Pasas", proceso_nombre="Frutas", cantidad_base_g=100),
        RecetaLinea(receta_id=0, nombre_mostrado="Proceso: Frutas", proceso_nombre="Masa final", tipo_linea="proceso", tipo_origen="process", proceso_origen_nombre="Frutas", cantidad_base_g=100),
    ])
    for data in (page.recipe_escandallo_data, page.recipe_elaboracion_data):
        data["proceso::Frutas::peso_pieza"] = "100"
        data["proceso::Masa final::peso_pieza"] = "500"
    saved = []
    monkeypatch.setattr(page, "_schedule_autosave", lambda: saved.append(True))
    def confirm(*args):
        assert args[-1] == QMessageBox.StandardButton.No
        assert "Frutas" in args[2] and "referencia" in args[2]
        return QMessageBox.StandardButton.Yes
    monkeypatch.setattr(QMessageBox, "warning", confirm)
    page.delete_process_btn.click()
    lines = page._build_lines()
    assert [(line.nombre_mostrado, line.cantidad_base_g) for line in lines] == [("Harina", 1000)]
    assert page.recipe_process_names == ["Masa final"]
    assert page._current_active_process() == "Masa final"
    for data in (page.recipe_escandallo_data, page.recipe_elaboracion_data):
        assert "proceso::Frutas::peso_pieza" not in data
        assert data["proceso::Masa final::peso_pieza"] == "500"
    assert saved
    assert json.loads(page._build_recipe_payload().elaboracion_data["recipe_process_order"]) == ["Masa final"]


def test_cancel_process_deletion_preserves_formula(page, monkeypatch):
    page._render_lines([RecetaLinea(receta_id=0, nombre_mostrado="Pasas", proceso_nombre="Frutas", cantidad_base_g=125)])
    page.recipe_elaboracion_data["proceso::Frutas::nota"] = "Conservar"
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: QMessageBox.StandardButton.No)
    monkeypatch.setattr(page, "_schedule_autosave", lambda: pytest.fail("No debe guardar al cancelar"))
    page.delete_process_btn.click()
    assert page.recipe_process_names == ["Masa final", "Frutas"]
    assert page._current_active_process() == "Frutas"
    assert page._build_lines()[0].cantidad_base_g == 125
    assert page.recipe_elaboracion_data["proceso::Frutas::nota"] == "Conservar"


def test_delete_protects_renamed_primary_process(page, monkeypatch):
    page.recipe_elaboracion_data["recipe_primary_process"] = "Principal"
    page._refresh_process_controls(["Principal", "Frutas"])
    page.active_process_combo.setCurrentText("Principal")
    notices = []
    monkeypatch.setattr(QMessageBox, "information", lambda *args: notices.append(args[2]))
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: pytest.fail("No debe pedir borrar el principal"))
    page.delete_process_btn.click()
    assert notices
    assert page.recipe_process_names == ["Principal", "Frutas"]


def test_delete_empty_process_preserves_other_empty_processes(page, monkeypatch):
    page._refresh_process_controls(["Masa final", "Frutas", "Cobertura"])
    monkeypatch.setattr(QMessageBox, "warning", lambda *args: QMessageBox.StandardButton.Yes)
    page.delete_process_btn.click()
    assert page.recipe_process_names == ["Masa final", "Cobertura"]
    assert not page._build_lines()


def test_recipe_ribbon_fits_customer_and_ireks_tabs(page):
    page.setStyleSheet((Path(__file__).resolve().parents[1] / "assets/styles.qss").read_text(encoding="utf-8-sig"))
    top = page.findChild(QWidget, "recipeTopRow")
    ribbon = page.findChild(QWidget, "recipeRibbon")
    assert not hasattr(page, "tech_recipe_btn")
    top.setFixedWidth(900)
    page.show()
    page.recipe_tabs.blockSignals(True)
    for index in (0, 1):
        page.recipe_tabs.setCurrentIndex(index)
        page._on_editor_tab_changed(0)
        QApplication.processEvents()
        assert page.load_base_btn.isVisible() == (index == 1)
        assert page.recipe_process_row.geometry().right() < ribbon.geometry().left()
        assert page.recipe_process_row.geometry().center().y() == ribbon.geometry().center().y()
        assert top.rect().contains(ribbon.geometry())
        buttons = [page.scale_btn, page.load_base_btn, page.recipe_pdf_btn, page.recipe_excel_btn]
        visible = [button for button in buttons if button.isVisible()]
        for button in visible:
            assert ribbon.rect().contains(button.geometry())
        for left, right in zip(visible, visible[1:]):
            assert left.geometry().right() < right.geometry().left()
    page.recipe_tabs.blockSignals(False)


def test_integer_quantities_display_without_decimals(page):
    page._render_lines([
        RecetaLinea(receta_id=0, nombre_mostrado="Harina", cantidad_base_g=152),
        RecetaLinea(receta_id=0, nombre_mostrado="Sal", cantidad_base_g=1.25),
    ])
    assert page.lines_table.item(0, page.COL_CANTIDAD).text() == "152 g"
    assert page.lines_table.item(1, page.COL_CANTIDAD).text() == "1,25 g"

def test_move_line_skips_other_processes_and_empty_rows(page, monkeypatch):
    page._render_lines([
        RecetaLinea(receta_id=0, nombre_mostrado="Pasas", proceso_nombre="Frutas", cantidad_base_g=125, notas="Remojadas", precio_kg_snapshot=7),
        RecetaLinea(receta_id=0, nombre_mostrado="Harina", proceso_nombre="Masa final", cantidad_base_g=500),
        RecetaLinea(receta_id=0),
        RecetaLinea(receta_id=0, nombre_mostrado="Naranja", proceso_nombre="Frutas", cantidad_base_g=75),
    ])
    before = [page._line_from_row(i).model_dump(exclude={"orden", "porcentaje_panadero"}) for i in range(4)]
    saves = []
    monkeypatch.setattr(page, "_schedule_autosave", lambda: saves.append(True))
    page.lines_table.selectRow(0)
    assert not page.move_line_up_btn.isEnabled()
    assert page.move_line_down_btn.isEnabled()
    page.move_line_down_btn.click()
    assert page.lines_table.selectionModel().selectedRows()[0].row() == 3
    assert [page._line_from_row(i).model_dump(exclude={"orden", "porcentaje_panadero"}) for i in range(4)] == [before[3], before[1], before[2], before[0]]
    assert page.move_line_up_btn.isEnabled()
    assert not page.move_line_down_btn.isEnabled()
    assert saves == [True]
    page.move_line_up_btn.click()
    assert page._line_from_row(0).nombre_mostrado == "Pasas"
    assert saves == [True, True]
    page.lines_table.selectRow(2)
    assert not page.move_line_up_btn.isEnabled() and not page.move_line_down_btn.isEnabled()
    page.lines_table.clearSelection()
    for button in (page.move_line_up_btn, page.move_line_down_btn):
        assert not button.isEnabled()
        normal = button.icon().pixmap(button.iconSize(), QIcon.Mode.Normal).toImage()
        disabled = button.icon().pixmap(button.iconSize(), QIcon.Mode.Disabled).toImage()
        assert not normal.isNull()
        assert disabled == normal
    page._move_line(1)
    assert saves == [True, True]


def test_moved_lines_persist_order_in_repository(page):
    from sqlmodel import SQLModel, Session, create_engine
    from app.models import Receta
    from app.repositories.recipe_repository import RecipeRepository
    page._render_lines([
        RecetaLinea(receta_id=0, nombre_mostrado="Pasas", proceso_nombre="Frutas", cantidad_base_g=125),
        RecetaLinea(receta_id=0, nombre_mostrado="Naranja", proceso_nombre="Frutas", cantidad_base_g=75),
    ])
    page.lines_table.selectRow(0)
    page.move_line_down_btn.click()
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        repo = RecipeRepository()
        saved = repo.save(session, Receta(nombre="Orden de prueba", codigo_receta="TEST-ORDEN"), page._build_lines())
        loaded = repo.get(session, saved.receta.id)
        page._render_lines(loaded.lineas)
    assert [(line.nombre_mostrado, line.orden) for line in page._build_lines()] == [("Naranja", 1), ("Pasas", 2)]
    engine.dispose()

def test_move_process_line_commits_pending_note(page):
    from PySide6.QtWidgets import QLineEdit
    page._render_lines([
        RecetaLinea(receta_id=0, nombre_mostrado="Proceso: Masa final", proceso_nombre="Frutas", tipo_linea="proceso", tipo_origen="process", proceso_origen_nombre="Masa final", cantidad_base_g=100, cantidad_origen_g=100),
        RecetaLinea(receta_id=0, nombre_mostrado="Pasas", proceso_nombre="Frutas", cantidad_base_g=50),
    ])
    page.show()
    QApplication.processEvents()
    page.lines_table.selectRow(0)
    page.lines_table.editItem(page.lines_table.item(0, page.COL_NOTA))
    QApplication.processEvents()
    editor = page.lines_table.findChild(QLineEdit)
    assert editor is not None
    editor.setText("Nota pendiente")
    page.move_line_down_btn.click()
    QApplication.processEvents()
    line = page._line_from_row(1)
    assert line.notas == "Nota pendiente"
    assert line.tipo_linea == "proceso" and line.proceso_origen_nombre == "Masa final"
    assert line.cantidad_base_g == line.cantidad_origen_g == 100
    page.active_process_combo.setCurrentText("Masa final")
    assert not page.move_line_up_btn.isEnabled() and not page.move_line_down_btn.isEnabled()

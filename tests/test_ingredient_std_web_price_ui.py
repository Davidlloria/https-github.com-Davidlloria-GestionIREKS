from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

from PySide6.QtWidgets import QApplication, QPushButton

from app.services.ingredient_std_service import IngredientStdService
from app.ui.widgets import ingredients_page


def test_edit_raw_material_opens_web_price_search(monkeypatch):
    app = QApplication.instance() or QApplication([])
    monkeypatch.setattr(IngredientStdService, "providers", lambda self: [])
    monkeypatch.setattr(IngredientStdService, "price_history", lambda self, article_id: [])
    monkeypatch.setattr(IngredientStdService, "nutrition", lambda self, article_id: None)
    opened = []
    monkeypatch.setattr(
        ingredients_page, "QDesktopServices", SimpleNamespace(openUrl=lambda url: opened.append(url.toString()) or True),
    )
    dialog = ingredients_page.IngredientStdArticleDialog(
        "Editar artículo", initial={"articulo_id": "private-id", "articulo_descripcion": "Azúcar  glas & cacao"},
    )
    button = next(button for button in dialog.findChildren(QPushButton) if button.text() == "Buscar precios en Internet")
    button.click()
    url, = opened
    parsed = urlparse(url)
    assert (parsed.scheme, parsed.netloc, parsed.path) == ("https", "www.google.com", "/search")
    assert parse_qs(parsed.query) == {"q": ["Azúcar glas & cacao precio €/kg España"]}
    assert dialog.price_history_table.rowCount() == 0
    dialog.close()
    app.processEvents()

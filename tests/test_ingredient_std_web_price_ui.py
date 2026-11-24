from threading import get_ident
from types import SimpleNamespace

import pytest
from PySide6.QtCore import QTimer
from PySide6.QtWidgets import QApplication, QMessageBox, QPushButton

from app.services.ingredient_std_service import IngredientStdService
from app.services.ingredient_web_price_service import IngredientWebPriceService, WebPriceOffer, WebPriceResult
from app.ui.widgets import ingredients_page
from app.ui.widgets.ingredient_web_prices_dialog import IngredientWebPricesDialog


@pytest.mark.parametrize("decision", ["close", "decline", "register"])
def test_web_prices_show_inside_article_and_require_confirmation_to_register(monkeypatch, decision):
    app = QApplication.instance() or QApplication([])
    monkeypatch.setattr(IngredientStdService, "providers", lambda self: [])
    monkeypatch.setattr(IngredientStdService, "nutrition", lambda self, article_id: None)
    writes, searches, confirmations, displayed = [], [], [], []
    monkeypatch.setattr(IngredientStdService, "upsert_price", lambda self, *args: writes.append(args))
    monkeypatch.setattr(IngredientStdService, "price_history", lambda self, article_id: [
        SimpleNamespace(id=1, fecha_precio=day, costo_neto=price) for _, price, day in writes
    ])
    main_thread = get_ident()

    def search(self, product, product_format):
        searches.append((product, product_format, get_ident()))
        return WebPriceResult((
            WebPriceOffer(supplier="Proveedor A", format="Bolsa 2 kg", price_eur=5, weight_kg=2,
                          vat="Incluido", canary_shipping="Consultar", url="https://ejemplo.es/oferta"),
            WebPriceOffer(supplier="Proveedor B", format="Bolsa", price_eur=3, weight_kg=None,
                          vat=None, canary_shipping=None, url="https://ejemplo.es/bolsa"),
        ))

    def confirm(*args):
        confirmations.append(args[2])
        return QMessageBox.StandardButton.Yes if decision == "register" else QMessageBox.StandardButton.No

    class ResultDialog(IngredientWebPricesDialog):
        def exec(self):
            timer = QTimer(self)
            timer.setInterval(15)

            def choose_when_loaded():
                if self.table.rowCount() != 2:
                    return
                timer.stop()
                self.table.selectRow(1)
                unavailable = not self.register_button.isEnabled()
                self.table.selectRow(0)
                displayed.append((
                    self.table.item(0, 2).text(), self.table.item(0, 3).text(),
                    self.table.item(0, 4).text(), self.table.item(0, 5).text(),
                    self.table.cellWidget(0, 6).text(), self.register_button.isEnabled(), unavailable,
                    len(writes),
                ))
                if decision == "close":
                    self.reject()
                else:
                    self.register_button.click()

            timer.timeout.connect(choose_when_loaded)
            timer.start()
            QTimer.singleShot(2500, self, self.reject)
            return super().exec()

    monkeypatch.setattr(IngredientWebPriceService, "search", search)
    monkeypatch.setattr(ingredients_page, "IngredientWebPricesDialog", ResultDialog)
    monkeypatch.setattr(QMessageBox, "question", confirm)
    dialog = ingredients_page.IngredientStdArticleDialog("Editar artículo", initial={
        "articulo_id": "private-id", "articulo_descripcion": "Azúcar  glas & cacao",
        "formato": "Bolsa", "formato_cantidad": 500, "formato_unidad": "g", "pvp_formato": 2.5,
    })
    button = next(button for button in dialog.findChildren(QPushButton) if button.text() == "Buscar precios en Internet")
    button.click()
    product, product_format, worker_thread = searches[0]
    assert (product, product_format) == ("Azúcar glas & cacao", "Bolsa 500 g")
    assert worker_thread != main_thread
    assert displayed == [(
        "5,00 €", "2,5000", "Incluido", "Consultar", '<a href="https://ejemplo.es/oferta">Ver oferta</a>',
        True, True, 0,
    )]
    if decision == "register":
        article, price, date = writes[0]
        assert (article, price, date) == ("private-id", 1.25, dialog.price_date_input.date().toPython())
        assert len(writes) == 1
        assert dialog.get_payload()["pvp_formato"] == 1.25
        assert dialog.price_history_table.item(0, 1).text() == "1.25 €"
    else:
        assert not writes
        assert dialog.get_payload()["pvp_formato"] == 2.5
        assert dialog.price_history_table.rowCount() == 0
    if decision != "close":
        assert "1,25 €" in confirmations[0]
    else:
        assert not confirmations
    dialog.close()
    app.processEvents()

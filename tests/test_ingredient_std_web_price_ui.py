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
@pytest.mark.parametrize(
    "unit, row, initial_amount, entered_amount, expected_price",
    [
        ("g", 0, "1,25", None, 1.25),
        ("g", 1, "3", "1,80", 1.80),
        ("l", 0, "5", None, 5),
    ],
    ids=["equivalent", "offer-without-weight", "article-without-weight"],
)
def test_web_prices_show_inside_article_and_require_confirmation_to_register(
    monkeypatch, decision, unit, row, initial_amount, entered_amount, expected_price,
):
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
                          url="https://ejemplo.es/oferta"),
            WebPriceOffer(supplier="Proveedor B", format="Bolsa", price_eur=3, weight_kg=None,
                          url="https://ejemplo.es/bolsa"),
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
                self.table.selectRow(row)
                displayed.append((
                    [self.table.horizontalHeaderItem(column).text() for column in range(self.table.columnCount())],
                    self.table.item(0, 2).text(), self.table.item(0, 3).text(), self.table.item(1, 3).text(),
                    self.source_link.text(), self.amount_input.text(), self.register_button.isEnabled(), len(writes),
                ))
                if entered_amount:
                    self.amount_input.setText("0")
                    displayed.append(self.register_button.isEnabled())
                    self.amount_input.setText(entered_amount)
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
        "formato": "Bolsa", "formato_cantidad": 500, "formato_unidad": unit, "pvp_formato": 2.5,
    })
    button = next(button for button in dialog.findChildren(QPushButton) if button.text() == "Buscar precios en Internet")
    button.click()
    product, product_format, worker_thread = searches[0]
    assert (product, product_format) == ("Azúcar glas & cacao", f"Bolsa 500 {unit}")
    assert worker_thread != main_thread
    path = "oferta" if row == 0 else "bolsa"
    assert displayed[0] == (
        ["Proveedor", "Formato", "Precio", "€/kg"], "5,00 €", "2,5000", "Sin peso",
        f'<a href="https://ejemplo.es/{path}">Ver oferta seleccionada</a>', initial_amount, True, 0,
    )
    if entered_amount:
        assert displayed[1] is False
    if decision == "register":
        article, price, date = writes[0]
        assert (article, price, date) == ("private-id", expected_price, dialog.price_date_input.date().toPython())
        assert len(writes) == 1
        assert dialog.get_payload()["pvp_formato"] == expected_price
        assert dialog.price_history_table.item(0, 1).text() == f"{expected_price:g} €"
    else:
        assert not writes
        assert dialog.get_payload()["pvp_formato"] == 2.5
        assert dialog.price_history_table.rowCount() == 0
    if decision != "close":
        assert f"{expected_price:g}".replace(".", ",") + " €" in confirmations[0]
    else:
        assert not confirmations
    dialog.close()
    app.processEvents()

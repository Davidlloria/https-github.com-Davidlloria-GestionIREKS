from __future__ import annotations

from html import escape
from math import isfinite

from PySide6.QtCore import QObject, QRunnable, QThreadPool, Qt, Signal, Slot
from PySide6.QtWidgets import (
    QAbstractItemView,
    QDialog,
    QDialogButtonBox,
    QHeaderView,
    QLabel,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
)

from app.services.ingredient_web_price_service import IngredientWebPriceService, WebPriceResult


class _SearchSignals(QObject):
    result_ready = Signal(object)


class _PriceSearchJob(QRunnable):
    def __init__(self, product: str, product_format: str) -> None:
        super().__init__()
        self.product = product
        self.product_format = product_format
        self.signals = _SearchSignals()

    def run(self) -> None:
        try:
            result = IngredientWebPriceService().search(self.product, self.product_format)
        except Exception:  # Keep a provider failure from leaving the dialog in its loading state.
            result = WebPriceResult(error="No se pudo completar la búsqueda de precios.")
        self.signals.result_ready.emit(result)


class IngredientWebPricesDialog(QDialog):
    def __init__(self, product: str, product_format: str, article_weight: float | None, parent=None) -> None:
        super().__init__(parent)
        self.setWindowTitle("Precios orientativos en Internet")
        self.resize(950, 415)
        self.article_weight = article_weight
        self.result = WebPriceResult()
        self.selected_price: float | None = None

        layout = QVBoxLayout(self)
        self.status = QLabel("Buscando precios en comercios y distribuidores de España…")
        self.status.setWordWrap(True)
        layout.addWidget(self.status)
        self.table = QTableWidget(0, 7)
        self.table.setHorizontalHeaderLabels(["Proveedor", "Formato", "Precio", "€/kg", "IVA", "Envío a Canarias", "Fuente"])
        self.table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.table.verticalHeader().hide()
        header = self.table.horizontalHeader()
        header.setSectionResizeMode(QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(5, QHeaderView.ResizeMode.Stretch)
        layout.addWidget(self.table, 1)

        self.selection_info = QLabel()
        self.selection_info.setWordWrap(True)
        layout.addWidget(self.selection_info)
        buttons = QDialogButtonBox()
        close_button = buttons.addButton("Cerrar", QDialogButtonBox.ButtonRole.RejectRole)
        close_button.setDefault(True)
        self.register_button = buttons.addButton("Registrar en histórico…", QDialogButtonBox.ButtonRole.ActionRole)
        self.register_button.setEnabled(False)
        self.register_button.setAutoDefault(False)
        self.register_button.clicked.connect(self._choose_price)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)
        self.table.itemSelectionChanged.connect(self._update_selection)

        job = _PriceSearchJob(product, product_format)
        job.signals.result_ready.connect(self._show_result, Qt.ConnectionType.QueuedConnection)
        QThreadPool.globalInstance().start(job)

    @Slot(object)
    def _show_result(self, result: WebPriceResult) -> None:
        self.result = result
        if result.error or not result.offers:
            self.status.setText(result.error or "No se encontraron ofertas con precio y fuente verificables.")
            return
        self.status.setText("Ofertas orientativas. El precio publicado puede variar según el formato, el IVA y el envío.")
        self.table.setRowCount(len(result.offers))
        for row, offer in enumerate(result.offers):
            per_kg = offer.price_per_kg
            values = (
                offer.supplier,
                offer.format,
                f"{offer.price_eur:.2f} €".replace(".", ","),
                f"{per_kg:.4f}".replace(".", ",") if per_kg is not None else "Sin peso",
                offer.vat or "Sin indicar",
                offer.canary_shipping or "Sin indicar",
            )
            for column, value in enumerate(values):
                item = QTableWidgetItem(value)
                item.setToolTip(value)
                self.table.setItem(row, column, item)
            source = QLabel(f'<a href="{escape(offer.url, quote=True)}">Ver oferta</a>')
            source.setToolTip(escape(offer.url))
            source.setOpenExternalLinks(True)
            source.setTextInteractionFlags(Qt.TextInteractionFlag.TextBrowserInteraction)
            self.table.setCellWidget(row, 6, source)
        self.table.resizeRowsToContents()
        self._update_selection()

    def _equivalent_price(self) -> float | None:
        rows = self.table.selectionModel().selectedRows()
        if not rows or self.article_weight is None:
            return None
        price_per_kg = self.result.offers[rows[0].row()].price_per_kg
        if price_per_kg is None:
            return None
        price = round(price_per_kg * self.article_weight, 4)
        return price if isfinite(price) and price > 0 else None

    def _update_selection(self) -> None:
        price = self._equivalent_price()
        self.register_button.setEnabled(price is not None)
        if price is not None:
            amount = f"{price:.4f}".rstrip("0").rstrip(".").replace(".", ",")
            self.selection_info.setText(f"PVP equivalente para el formato de la ficha: {amount} €.")
        elif self.article_weight is None:
            self.selection_info.setText("Indica el peso del formato en la ficha para calcular un PVP equivalente.")
        elif not any(offer.price_per_kg is not None for offer in self.result.offers):
            self.selection_info.setText("Las ofertas encontradas no indican un peso comparable.")
        else:
            self.selection_info.setText("Selecciona una oferta con peso indicado para registrar el PVP equivalente.")

    def _choose_price(self) -> None:
        self.selected_price = self._equivalent_price()
        if self.selected_price is not None:
            self.accept()

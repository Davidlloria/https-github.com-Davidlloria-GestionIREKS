from __future__ import annotations

from html import escape
from math import isfinite

from PySide6.QtCore import QObject, QRunnable, QThreadPool, Qt, Signal, Slot
from PySide6.QtWidgets import (
    QAbstractItemView,
    QDialog,
    QDialogButtonBox,
    QFormLayout,
    QHeaderView,
    QLabel,
    QLineEdit,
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
        self.resize(740, 415)
        self.article_weight = article_weight
        self.result = WebPriceResult()
        self.selected_price: float | None = None

        layout = QVBoxLayout(self)
        self.status = QLabel("Buscando precios en comercios y distribuidores de España…")
        self.status.setWordWrap(True)
        layout.addWidget(self.status)
        self.table = QTableWidget(0, 4)
        self.table.setHorizontalHeaderLabels(["Proveedor", "Formato", "Precio", "€/kg"])
        self.table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.table.verticalHeader().hide()
        header = self.table.horizontalHeader()
        header.setSectionResizeMode(QHeaderView.ResizeMode.ResizeToContents)
        header.setSectionResizeMode(1, QHeaderView.ResizeMode.Stretch)
        layout.addWidget(self.table, 1)

        self.selection_info = QLabel()
        self.selection_info.setWordWrap(True)
        layout.addWidget(self.selection_info)
        self.source_link = QLabel()
        self.source_link.setOpenExternalLinks(True)
        self.source_link.setTextInteractionFlags(Qt.TextInteractionFlag.TextBrowserInteraction)
        layout.addWidget(self.source_link)
        self.amount_input = QLineEdit()
        self.amount_input.setMaximumWidth(130)
        self.amount_input.setEnabled(False)
        form = QFormLayout()
        form.addRow("Importe a registrar (€)", self.amount_input)
        layout.addLayout(form)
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
        self.amount_input.textChanged.connect(self._update_register_button)

        job = _PriceSearchJob(product, product_format)
        job.signals.result_ready.connect(self._show_result, Qt.ConnectionType.QueuedConnection)
        QThreadPool.globalInstance().start(job)

    @Slot(object)
    def _show_result(self, result: WebPriceResult) -> None:
        self.result = result
        if result.error or not result.offers:
            self.status.setText(result.error or "No se encontraron ofertas con precio y fuente verificables.")
            return
        self.status.setText("Ofertas orientativas. Selecciona una para cargar su precio.")
        self.table.setRowCount(len(result.offers))
        for row, offer in enumerate(result.offers):
            per_kg = offer.price_per_kg
            values = (
                offer.supplier,
                offer.format,
                f"{offer.price_eur:.2f} €".replace(".", ","),
                f"{per_kg:.4f}".replace(".", ",") if per_kg is not None else "Sin peso",
            )
            for column, value in enumerate(values):
                item = QTableWidgetItem(value)
                item.setToolTip(value)
                self.table.setItem(row, column, item)
        self.table.resizeRowsToContents()
        self._update_selection()

    def _entered_price(self) -> float | None:
        try:
            price = round(float(self.amount_input.text().strip().replace(",", ".")), 4)
        except ValueError:
            return None
        return price if isfinite(price) and price > 0 else None

    def _update_selection(self) -> None:
        rows = self.table.selectionModel().selectedRows()
        self.amount_input.setEnabled(bool(rows))
        if not rows:
            self.selection_info.clear()
            self.source_link.clear()
            self.amount_input.clear()
            self._update_register_button()
            return

        offer = self.result.offers[rows[0].row()]
        per_kg = offer.price_per_kg
        equivalent = round(per_kg * self.article_weight, 4) if per_kg is not None and self.article_weight is not None else None
        if equivalent is not None and isfinite(equivalent) and equivalent > 0:
            price = equivalent
            self.selection_info.setText("Importe equivalente al formato de la ficha. Puedes ajustarlo antes de registrar.")
        else:
            price = offer.price_eur
            self.selection_info.setText(
                "Se ha cargado el precio publicado. Si el formato difiere del de la ficha, ajusta el importe antes de registrar."
            )
        self.source_link.setText(f'<a href="{escape(offer.url, quote=True)}">Ver oferta seleccionada</a>')
        self.amount_input.setText(f"{price:.4f}".rstrip("0").rstrip(".").replace(".", ","))
        self._update_register_button()

    def _update_register_button(self) -> None:
        self.register_button.setEnabled(self.amount_input.isEnabled() and self._entered_price() is not None)

    def _choose_price(self) -> None:
        self.selected_price = self._entered_price()
        if self.selected_price is not None:
            self.accept()

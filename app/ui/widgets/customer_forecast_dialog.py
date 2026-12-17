import json
from dataclasses import replace
from html import escape
from datetime import date
from decimal import Decimal
from pathlib import Path
import unicodedata

from PySide6.QtCore import QDate, QSize, Qt
from PySide6.QtGui import QColor, QIcon, QIntValidator, QTextCharFormat
from PySide6.QtWidgets import (
    QWidget, QCheckBox, QCalendarWidget, QComboBox, QTextEdit, QAbstractItemView, QDateEdit, QDialog, QHBoxLayout, QListWidget, QListWidgetItem,
    QFileDialog, QHeaderView, QLabel, QLineEdit, QMessageBox, QPushButton,
    QTableWidget, QTableWidgetItem, QVBoxLayout,
)

from app.services.recipe_mail_service import RecipeMailService
from app.services.customer_forecast_service import CustomerForecastService, restore_forecast_lines
from app.services.customer_forecast_export_service import COLUMNS, OUTPUT_ORDER, export_forecast_excel


FORECAST_STYLE = """
QDialog { background: #f4f6f9; color: #243247; }
QLabel { color: #475569; }
QPushButton { background: white; color: #334155; border: 1px solid #cbd5e1;
    border-radius: 6px; padding: 7px 14px; min-height: 20px; }
QPushButton:hover { background: #eaf0f8; }
QPushButton:disabled { color: #94a3b8; background: #f1f5f9; }
QPushButton#forecastPrimary { background: #2563eb; color: white; border-color: #2563eb; }
QPushButton#forecastPrimary:disabled { background: #cbd5e1; border-color: #cbd5e1; }
QLineEdit, QDateEdit { background: white; color: #243247;
    border: 1px solid #cbd5e1; border-radius: 5px; padding: 5px; min-height: 22px; }
QDateEdit:disabled { color: #334155; background: #f1f5f9; }
QTableWidget, QListWidget { background: white; alternate-background-color: #f8fafc;
    border: 1px solid #dbe3ed; border-radius: 6px; color: #243247;
    selection-background-color: #dbeafe; selection-color: #1e3a5f; }
QTableWidget::item, QListWidget::item { padding: 6px; }
QHeaderView::section { background: #edf2f7; color: #334155; border: none;
    border-bottom: 1px solid #dbe3ed; padding: 9px 6px; font-weight: 600; }
QLabel#forecastTotal { font-size: 20px; font-weight: 600; color: #17365c; }
"""


class ForecastIntegerEdit(QLineEdit):
    """Keyboard/paste input scoped to forecasts, with no stepping controls."""

    def __init__(self, minimum, maximum, value):
        super().__init__(str(value))
        self.setValidator(QIntValidator(minimum, maximum, self))
        self.setAlignment(Qt.AlignmentFlag.AlignRight)
        self.setToolTip(f"Introduce un entero entre {minimum} y {maximum}")

    def value(self):
        return int(self.text()) if self.text().isdecimal() and self.hasAcceptableInput() else None

    def setValue(self, value):
        self.setText(str(value))


class ForecastArticleDialog(QDialog):
    """Choose a product and explicitly confirm one stock lot."""

    def __init__(self, products, service, parent=None):
        super().__init__(parent)
        self.setObjectName("forecastArticleDialog")
        self.setWindowTitle("Añadir artículo")
        self.setStyleSheet(FORECAST_STYLE)
        self.resize(900, 620)
        self.selection = None
        self._catalog = products
        self.service = service
        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 18, 20, 18)
        layout.setSpacing(10)
        self.search = QLineEdit()
        self.search.setPlaceholderText("Buscar por referencia o nombre (cualquier fragmento)…")
        self.search.setClearButtonEnabled(True)
        self.search.setObjectName("forecastProductSearch")
        layout.addWidget(self.search)
        self.matches = QLabel()
        layout.addWidget(self.matches)
        self.products = QListWidget()
        self.products.setMaximumHeight(165)
        layout.addWidget(self.products)
        layout.addWidget(QLabel("Lotes disponibles · Selecciona una fila y pulsa Añadir, o haz doble clic"))
        self.lots = QTableWidget(0, 3)
        self.lots.setHorizontalHeaderLabels(["Lote", "Caducidad", "Stock (envases)"])
        self.lots.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.lots.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.lots.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.lots.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Stretch)
        self.lots.verticalHeader().hide()
        self.lots.verticalHeader().setDefaultSectionSize(38)
        self.lots.setShowGrid(False)
        self.lots.setAlternatingRowColors(True)
        layout.addWidget(self.lots, 1)
        self.message = QLabel()
        self.message.setWordWrap(True)
        layout.addWidget(self.message)
        actions = QHBoxLayout()
        self.unconfirmed = QPushButton("Añadir sin lote confirmado")
        self.unconfirmed.clicked.connect(self._without_lot)
        actions.addWidget(self.unconfirmed)
        actions.addStretch()
        cancel = QPushButton("Cancelar")
        cancel.clicked.connect(self.reject)
        actions.addWidget(cancel)
        self.add_button = QPushButton("Añadir lote seleccionado")
        self.add_button.setObjectName("forecastPrimary")
        self.add_button.clicked.connect(self._confirm_lot)
        actions.addWidget(self.add_button)
        layout.addLayout(actions)
        self.search.textChanged.connect(self._filter_products)
        self.products.currentItemChanged.connect(self._load_lots)
        self.lots.itemSelectionChanged.connect(self._update_add)
        self.lots.cellDoubleClicked.connect(self._confirm_lot)
        self._filter_products()
        self.search.setFocus()

    @staticmethod
    def _search_text(text):
        return "".join(c for c in unicodedata.normalize("NFD", text.casefold()) if not unicodedata.combining(c))

    def _filter_products(self):
        words = self._search_text(self.search.text()).split()
        matches = [p for p in self._catalog if all(w in self._search_text(p.label) for w in words)]
        self.products.blockSignals(True)
        self.products.clear()
        for product in matches:
            item = QListWidgetItem(product.label + (" · Sin tarifa" if product.price is None else ""))
            item.setData(Qt.ItemDataRole.UserRole, product)
            self.products.addItem(item)
        self.products.blockSignals(False)
        self.matches.setText(f"{len(matches)} artículos encontrados" if matches else "Sin coincidencias")
        if matches:
            self.products.setCurrentRow(0)
        else:
            self._load_lots()

    def _product(self):
        item = self.products.currentItem()
        return item.data(Qt.ItemDataRole.UserRole) if item else None

    def _load_lots(self):
        self.lots.setRowCount(0)
        self.message.clear()
        product = self._product()
        self.unconfirmed.setEnabled(product is not None)
        self.add_button.setEnabled(False)
        if product is None:
            return
        try:
            lots = self.service.lots(product.article_id)
        except Exception as exc:
            self.message.setText(f"No se pudo consultar el stock: {exc}")
            return
        self.lots.setRowCount(len(lots))
        for row, lot in enumerate(lots):
            values = [lot.lot or "Sin número", lot.expiry.strftime("%d/%m/%Y") if lot.expiry else "Pendiente",
                      f"{lot.available:g}"]
            for column, value in enumerate(values):
                self.lots.setItem(row, column, QTableWidgetItem(value))
            self.lots.item(row, 0).setData(Qt.ItemDataRole.UserRole, lot)
        self.message.setText("Stock informativo; no se reserva." if lots else "Este artículo no tiene lotes con stock disponible.")

    def _update_add(self):
        self.add_button.setEnabled(bool(self.lots.selectedItems()))

    def _confirm_lot(self, *_):
        row = self.lots.currentRow()
        if row >= 0 and self.lots.selectedItems() and self._product() is not None:
            self.selection = (self._product(), self.lots.item(row, 0).data(Qt.ItemDataRole.UserRole))
            self.accept()

    def _without_lot(self):
        if self._product() is not None:
            self.selection = (self._product(), None)
            self.accept()


class ForecastTable(QTableWidget):
    def resizeEvent(self, event):
        super().resizeEvent(event)
        header = self.horizontalHeader()
        widths = {9: 125, 7: 135, 1: 78, 10: 76, 2: 120, 4: 145, 5: 145, 8: 125}
        available = self.viewport().width()
        scale = min(1, available / (sum(widths.values()) + 140))
        for column, width in widths.items():
            header.resizeSection(column, int(width * scale))


class CustomerForecastDialog(QDialog):
    def __init__(self, customer, parent=None, *, service=None):
        super().__init__(parent)
        self.service = service or CustomerForecastService()
        self.customer_id = customer.cliente_id
        self.customer_name = customer.cliente_nombre_comercial
        self.setObjectName("customerForecastDialog")
        self.email = getattr(customer, "cliente_email", "") or ""
        self.kind = QComboBox()
        self.kind.addItems(["Previsión", "Presupuesto"])
        self.setWindowTitle(f"Previsiones/Pedidos · {self.customer_name}")
        self.resize(min(1360, self.screen().availableGeometry().width() - 32), 640)
        self.setStyleSheet(FORECAST_STYLE)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 18, 20, 18)
        layout.setSpacing(12)
        controls = QHBoxLayout()
        self.distributor = QLabel()
        controls.addWidget(self.kind)
        self.order_button = QPushButton("Convertir en pedido")
        self.order_button.clicked.connect(self._convert_order)
        controls.addWidget(self.order_button)
        controls.addWidget(self.distributor)
        distributor_id = getattr(customer, "distribuidor_id", "")
        name = self.service.distributor_name(distributor_id) if distributor_id else ""
        controls.addWidget(QLabel(f"Distribuidor: {name or 'Sin identificar'}"))
        controls.addStretch()
        controls.addWidget(QLabel("Año de tarifa:"))
        self.year = ForecastIntegerEdit(2000, 9999, date.today().year)
        self.year.setFixedWidth(90)
        controls.addWidget(self.year)
        self.price_button = QPushButton("Actualizar precios")
        self.price_button.setToolTip("Aplicar la tarifa del año actual según el tipo de cliente a esta copia")
        self.price_button.clicked.connect(self._refresh_prices)
        self.price_button.hide()
        controls.addWidget(self.price_button)
        layout.addLayout(controls)
        actions = QHBoxLayout()
        self.add_button = QPushButton("Añadir artículo")
        self.add_button.setObjectName("forecastPrimary")
        self.add_button.clicked.connect(self._choose_article)
        actions.addWidget(self.add_button)
        self.remove_button = QPushButton("Eliminar línea")
        self.remove_button.clicked.connect(self._remove_line)
        actions.addWidget(self.remove_button)
        self.excel_button = QPushButton("Exportar a Excel")
        self.excel_button.clicked.connect(self._export_excel)
        self.saved_snapshot = None
        self.save_button = QPushButton("Guardar")
        self.save_button.clicked.connect(self._save)
        actions.addWidget(self.save_button)
        actions.addWidget(self.excel_button)
        self.preview_button = QPushButton("Preparar correo")
        self.preview_button.clicked.connect(self._preview)
        self.refresh_button = QPushButton("Actualizar stock y lotes")
        self.refresh_button.clicked.connect(self._refresh_stock)
        self.refresh_button.hide()
        actions.addWidget(self.refresh_button)
        actions.addWidget(self.preview_button)
        actions.addStretch()
        self.line_count = QLabel("Sin artículos")
        actions.addWidget(self.line_count)
        layout.addLayout(actions)
        self.table = ForecastTable(0, 11)
        self.table.setHorizontalHeaderLabels([
            "Producto IREKS", "Envases", "Tarifa €/envase", "Importe €",
            "Entrega prevista", "Caducidad", "Estado", "Lote", "Stock consultado", "Cód. distribuidor", "€/kg",
        ])
        self.table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.table.verticalHeader().hide()
        self.table.verticalHeader().setDefaultSectionSize(46)
        self.table.setAlternatingRowColors(True)
        self.table.setShowGrid(False)
        self.table.setColumnHidden(3, True)  # Keep line amounts for the mail preview.
        self.table.setColumnHidden(6, True)
        header = self.table.horizontalHeader()
        header.moveSection(7, 1)
        header.moveSection(9, 0)
        header.moveSection(10, 4)
        for column in (2, 8, 10):
            self.table.horizontalHeaderItem(column).setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        header.setSectionResizeMode(QHeaderView.ResizeMode.Fixed)
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        layout.addWidget(self.table, 1)
        self.status = QLabel()
        self.status.setWordWrap(True)
        layout.addWidget(self.status)
        self.total = QLabel()
        self.total.setObjectName("forecastTotal")
        layout.addWidget(self.total, alignment=Qt.AlignmentFlag.AlignRight)
        note = QLabel(
            "No reserva stock · Importes sin impuestos ni transporte"
        )
        note.setWordWrap(True)
        layout.addWidget(note)
        close_button = QPushButton("Cerrar")
        close_button.clicked.connect(self.reject)
        layout.addWidget(close_button, alignment=Qt.AlignmentFlag.AlignRight)
        self.kind.currentTextChanged.connect(self._recalculate)
        self.year.textChanged.connect(self._load_catalog)
        self._load_catalog()

    def restore(self, snapshot):
        tariff, year = snapshot["tariff"].rsplit(" · ", 1)
        self.refresh_button.show()
        self.price_button.show()
        self.preview_button.setText("Volver a preparar correo")
        self.customer_name = snapshot["customer"]
        self.setWindowTitle(f"Historial · {self.customer_name} · Precios y stock guardados")
        if snapshot["kind"] == "Pedido":
            self._show_order()
        else:
            self.kind.setCurrentText(snapshot["kind"])
        self.year.blockSignals(True)
        self.year.setValue(int(year))
        self.year.blockSignals(False)
        self.tariff_name = tariff
        self._load_catalog(tariff=tariff)
        for product, lot, quantity, delivery, expiry in restore_forecast_lines(snapshot):
            self._add_line(product, lot)
            row = self.table.rowCount() - 1
            self.table.cellWidget(row, 1).setValue(quantity)
            for column, value in ((4, delivery), (5, expiry)):
                if value:
                    self.table.cellWidget(row, column).setDate(QDate(value.year, value.month, value.day))
        self.saved_snapshot = self._snapshot()
        self._recalculate()

    def _load_catalog(self, *_args, tariff=None):
        if self.year.value() is None:
            self._catalog = []
            self.add_button.setEnabled(False)
            self.distributor.setText("Introduce un año válido entre 2000 y 9999.")
            self._recalculate()
            return
        try:
            options = {"tariff": tariff} if tariff else {}
            name, products = self.service.catalog(self.customer_id, self.year.value(), **options)
        except Exception as exc:
            self.distributor.setText(f"No se pudo cargar la tarifa: {exc}")
            products = []
        else:
            self.tariff_name = name
            self.distributor.setText(f"Tarifa aplicada: {name}")
        self._catalog = products
        self.add_button.setEnabled(bool(products))
        if not products and not self.distributor.text().startswith("No se pudo"):
            self.distributor.setText(self.distributor.text() + " · Sin productos activos")
        self._recalculate()

    def _choose_article(self):
        picker = ForecastArticleDialog(self._catalog, self.service, self)
        if picker.exec() == QDialog.DialogCode.Accepted and picker.selection is not None:
            self._add_line(*picker.selection)

    @staticmethod
    def _date_editor():
        editor = QDateEdit()
        editor.setCalendarPopup(True)
        editor.setDisplayFormat("dd/MM/yyyy")
        editor.setMinimumDate(QDate(1900, 1, 1))
        editor.setSpecialValueText("Pendiente")
        editor.setDate(editor.minimumDate())
        today = QDate.currentDate()
        calendar = editor.calendarWidget()
        calendar.setMinimumSize(380, 310)
        calendar.setFirstDayOfWeek(Qt.DayOfWeek.Monday)
        calendar.setVerticalHeaderFormat(QCalendarWidget.VerticalHeaderFormat.NoVerticalHeader)
        calendar.setStyleSheet("""
            QWidget, QCheckBox, QCalendarWidget, QCalendarWidget * { font-family: "Segoe UI"; }
            QCalendarWidget { background: white; color: #17365c; }
            QCalendarWidget QWidget#qt_calendar_navigationbar { background: #17365c; }
            QCalendarWidget QToolButton {
                background: transparent; color: white; border: none;
                font-size: 15px; font-weight: bold; padding: 6px; min-height: 26px;
            }
            QCalendarWidget QToolButton:hover, QCalendarWidget QMenu::item:selected {
                background: #2563eb; color: white;
            }
            QCalendarWidget QMenu, QCalendarWidget QSpinBox, QCalendarWidget QLineEdit {
                background: white; color: #17365c; font-size: 15px; padding: 2px;
            }
            QCalendarWidget QAbstractItemView {
                background: white; alternate-background-color: #edf2f7; color: #17365c;
                selection-background-color: #1d4ed8; selection-color: white;
                font-size: 15px; border: none; outline: 0;
            }
        """)
        header = QTextCharFormat()
        header.setForeground(QColor("#17365c"))
        header.setBackground(QColor("#e2e8f0"))
        calendar.setHeaderTextFormat(header)
        weekend = QTextCharFormat()
        weekend.setForeground(QColor("#a32136"))
        for day in (Qt.DayOfWeek.Saturday, Qt.DayOfWeek.Sunday):
            calendar.setWeekdayTextFormat(day, weekend)
        calendar.setCurrentPage(today.year(), today.month())
        return editor

    def _add_line(self, product, lot=None):
        if product is None:
            return
        row = self.table.rowCount()
        self.table.insertRow(row)
        item = QTableWidgetItem(product.name or product.label)
        item.setToolTip(product.label)
        self.table.setItem(row, 9, QTableWidgetItem(product.distributor_code or "—"))
        kg = self._money(product.price_kg) if product.price_kg is not None else "—"
        self.table.setItem(row, 10, QTableWidgetItem(kg))
        item.setData(Qt.ItemDataRole.UserRole, product)
        self.table.setItem(row, 0, item)
        self.table.item(row, 10).setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        quantity = ForecastIntegerEdit(1, 1000000, 1)
        self.table.setCellWidget(row, 1, quantity)
        quantity.textChanged.connect(self._recalculate)
        for column in (4, 5):
            editor = self._date_editor()
            self.table.setCellWidget(row, column, editor)
            editor.dateChanged.connect(self._recalculate)
        self._set_lot(row, lot)
        self.year.setEnabled(False)
        self.table.selectRow(row)
        self._recalculate()

    def _set_lot(self, row, lot):
        item = self.table.item(row, 0)
        item.setData(Qt.ItemDataRole.UserRole + 1, lot)
        self.table.setItem(row, 7, QTableWidgetItem(
            lot.lot or "Sin número" if lot else "Sin confirmar"
        ))
        self.table.setItem(row, 8, QTableWidgetItem(f"{lot.available:g}" if lot else "—"))
        self.table.item(row, 8).setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        if lot:
            self.table.item(row, 8).setToolTip(f"Consultado el {lot.consulted:%d/%m/%Y %H:%M}")
            self.table.item(row, 7).setToolTip(f"Stock consultado: {lot.available:g} envases")
        editor = self.table.cellWidget(row, 5)
        editor.blockSignals(True)
        editor.setDate(QDate(lot.expiry.year, lot.expiry.month, lot.expiry.day)
                       if lot and lot.expiry else editor.minimumDate())
        editor.setEnabled(lot is None)
        editor.blockSignals(False)

    @staticmethod
    def _catalog_match(product, catalog):
        if product.article_id and not product.article_id.startswith("legacy:"):
            matches = [p for p in catalog if p.article_id == product.article_id]
        else:
            matches = [p for p in catalog if p.name == product.name and
                       (not product.distributor_code or p.distributor_code == product.distributor_code)]
        return matches[0] if len(matches) == 1 else None

    def _refresh_prices(self):
        year = date.today().year
        try:
            tariff, catalog = self.service.catalog(self.customer_id, year)
        except Exception as exc:
            QMessageBox.warning(self, "Actualizar precios", f"No se pudo consultar la tarifa.\n{exc}")
            return
        updated = []
        missing = []
        for row in range(self.table.rowCount()):
            item = self.table.item(row, 0)
            product = item.data(Qt.ItemDataRole.UserRole)
            match = self._catalog_match(product, catalog)
            if not match or match.price is None:
                missing.append(item.text())
            updated.append(replace(
                product, article_id=match.article_id if match else product.article_id,
                price=match.price if match else None, price_kg=match.price_kg if match else None,
            ))
        if missing:
            message = (f"Tarifa {tariff} · {year}. Estos artículos no tienen precio confirmado y quedarán "
                       "sin tarifa en la copia:\n\n" + "\n".join(missing) + "\n\n¿Aplicar la actualización?")
            if QMessageBox.question(self, "Actualizar precios", message,
                                    QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
                                    QMessageBox.StandardButton.No) != QMessageBox.StandardButton.Yes:
                return
        self.year.blockSignals(True)
        self.year.setValue(year)
        self.year.blockSignals(False)
        self.tariff_name = tariff
        self.distributor.setText(f"Tarifa aplicada: {tariff}")
        self._catalog = catalog
        self.add_button.setEnabled(bool(catalog))
        for row, product in enumerate(updated):
            self.table.item(row, 0).setData(Qt.ItemDataRole.UserRole, product)
            self.table.item(row, 10).setText(self._money(product.price_kg) if product.price_kg is not None else "—")
        self.setWindowTitle(f"Historial · {self.customer_name} · Precios actualizados a {year}")
        self._recalculate()

    def _refresh_stock(self):
        dialog = QDialog(self)
        dialog.setWindowTitle("Actualizar stock, lotes y caducidad")
        dialog.resize(980, 440)
        layout = QVBoxLayout(dialog)
        layout.addWidget(QLabel("Elige los lotes para esta copia. Las líneas sin lote quedarán sin stock ni caducidad confirmados."))
        table = QTableWidget(self.table.rowCount(), 3)
        table.setHorizontalHeaderLabels(["Producto", "Lote anterior", "Lote actual · Caducidad · Stock · Almacén"])
        table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        table.horizontalHeader().setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        table.setColumnWidth(0, 250)
        table.setColumnWidth(1, 140)
        table.verticalHeader().setDefaultSectionSize(42)
        layout.addWidget(table)
        cache = {}
        choices = []
        for row in range(table.rowCount()):
            item = self.table.item(row, 0)
            product = item.data(Qt.ItemDataRole.UserRole)
            previous = item.data(Qt.ItemDataRole.UserRole + 1)
            table.setItem(row, 0, QTableWidgetItem(item.text()))
            table.setItem(row, 1, QTableWidgetItem(self.table.item(row, 7).text()))
            combo = QComboBox()
            table.setCellWidget(row, 2, combo)
            if not product.article_id or product.article_id.startswith("legacy:"):
                match = self._catalog_match(product, self._catalog)
                if not match:
                    combo.addItem("Artículo sin identificar · Se conserva la línea histórica")
                    combo.setEnabled(False)
                    continue
                product = replace(product, article_id=match.article_id)
            try:
                if product.article_id not in cache:
                    cache[product.article_id] = self.service.lots(product.article_id)
            except Exception as exc:
                QMessageBox.warning(self, "Actualizar stock", f"No se pudo consultar {item.text()}.\n{exc}")
                dialog.deleteLater()
                return
            lots = cache[product.article_id]
            combo.addItem("Seleccionar lote o dejar sin confirmar" if lots else "Sin existencias · Sin confirmar")
            candidates = []
            for lot in lots:
                expiry = lot.expiry.strftime("%d/%m/%Y") if lot.expiry else "Pendiente"
                expired = lot.expiry and lot.expiry < date.today()
                prefix = "CADUCADO · " if expired else ""
                combo.addItem(f"{prefix}{lot.lot or 'Sin número'} · {expiry} · {lot.available:g} env. · {lot.warehouse_name}", lot)
                if (previous and not expired and lot.lot and lot.lot == previous.lot
                        and lot.warehouse_id == previous.warehouse_id):
                    candidates.append(combo.count() - 1)
            if len(candidates) == 1:
                combo.setCurrentIndex(candidates[0])
            choices.append((row, product, combo))
        actions = QHBoxLayout()
        cancel = QPushButton("Cancelar")
        cancel.clicked.connect(dialog.reject)
        actions.addWidget(cancel)
        apply_button = QPushButton("Aplicar a la copia")
        apply_button.setEnabled(bool(choices))
        apply_button.clicked.connect(dialog.accept)
        actions.addWidget(apply_button)
        layout.addLayout(actions)
        if dialog.exec() == QDialog.DialogCode.Accepted:
            for row, product, combo in choices:
                self.table.item(row, 0).setData(Qt.ItemDataRole.UserRole, product)
                self._set_lot(row, combo.currentData())
            self.setWindowTitle(f"Historial · {self.customer_name} · Copia de trabajo")
            self._recalculate()
        dialog.deleteLater()

    def _remove_line(self):
        row = self.table.currentRow()
        if row >= 0:
            self.table.removeRow(row)
        self.year.setEnabled(self.table.rowCount() == 0)
        self._recalculate()

    @staticmethod
    def _money(value):
        return format(value, "f").replace(".", ",")

    def _recalculate(self):
        invalid = [r for r in range(self.table.rowCount()) if self.table.cellWidget(r, 1).value() is None]
        self.excel_button.setEnabled(bool(self.table.rowCount()) and not invalid and self.year.value() is not None)
        self.preview_button.setEnabled(self.excel_button.isEnabled())
        self.refresh_button.setEnabled(self.excel_button.isEnabled())
        self.price_button.setEnabled(self.excel_button.isEnabled())
        self.order_button.setEnabled(self.excel_button.isEnabled() and self.kind.currentText() != "Pedido")
        self.save_button.setEnabled(False)
        if invalid:
            self.total.setText("Total pendiente: revisa las cantidades")
            self.status.setText("Introduce una cantidad entera de 1 a 1000000 en las líneas: " + ", ".join(str(r + 1) for r in invalid))
            self.status.show()
            for row in invalid:
                self.table.setItem(row, 3, QTableWidgetItem("Pendiente"))
            return
        total = Decimal("0.00")
        missing = 0
        quantities = {}
        for row in range(self.table.rowCount()):
            item = self.table.item(row, 0)
            lot = item.data(Qt.ItemDataRole.UserRole + 1)
            if lot:
                product = item.data(Qt.ItemDataRole.UserRole)
                key = (product.article_id, lot.warehouse_id, lot.lot, lot.expiry)
                quantities[key] = quantities.get(key, 0) + self.table.cellWidget(row, 1).value()
        for row in range(self.table.rowCount()):
            product = self.table.item(row, 0).data(Qt.ItemDataRole.UserRole)
            amount = self.service.amount(self.table.cellWidget(row, 1).value(), product.price)
            self.table.setItem(row, 2, QTableWidgetItem(
                self._money(product.price) if product.price is not None else "Sin tarifa"
            ))
            self.table.item(row, 2).setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            self.table.setItem(row, 3, QTableWidgetItem(
                self._money(amount) if amount is not None else "Pendiente"
            ))
            if amount is None:
                missing += 1
            else:
                total += amount
            delivery, expiry = (self.table.cellWidget(row, c) for c in (4, 5))
            pending = delivery.date() == delivery.minimumDate() or expiry.date() == expiry.minimumDate()
            status = "Fechas pendientes" if pending else ""
            if expiry.date() != expiry.minimumDate() and expiry.date() < QDate.currentDate():
                status = "Caducado"
            if not pending and expiry.date() < delivery.date():
                status = " · ".join(filter(None, [status, "Caduca antes de la entrega"]))
            lot = self.table.item(row, 0).data(Qt.ItemDataRole.UserRole + 1)
            if lot:
                key = (product.article_id, lot.warehouse_id, lot.lot, lot.expiry)
                if quantities[key] > lot.available:
                    status = " · ".join(filter(None, [status, "Cantidad supera stock del lote"]))
            self.table.setItem(row, 6, QTableWidgetItem(status))
        label = "Subtotal valorado" if missing else "Total"
        self.total.setText(f"{label}: {self._money(total)} €" + (
            f" · Incompleto: {missing} línea(s) sin tarifa" if missing else ""
        ))
        self.remove_button.setEnabled(self.table.rowCount() > 0)
        self.line_count.setText(f"{self.table.rowCount()} líneas" if self.table.rowCount() else "Sin artículos")
        notices = [f"Línea {r + 1}: {self.table.item(r, 6).text()}" for r in range(self.table.rowCount()) if self.table.item(r, 6).text()]
        self.status.setText(" · ".join(notices))
        self.status.setVisible(bool(notices))

        if self.table.rowCount():
            saved = self.saved_snapshot is not None and self._snapshot() == self.saved_snapshot
            self.save_button.setEnabled(not saved)
            self.save_button.setText("Guardado" if saved else "Guardar nueva versión" if self.saved_snapshot else "Guardar")

    def _snapshot(self):
        rows = []
        identities = []
        for index, row in enumerate(self._output_rows()):
            lot = self.table.item(index, 0).data(Qt.ItemDataRole.UserRole + 1)
            product = self.table.item(index, 0).data(Qt.ItemDataRole.UserRole)
            identities.append({"article_id": product.article_id, "label": product.label,
                               "warehouse_id": lot.warehouse_id if lot else ""})
            values = []
            for column in OUTPUT_ORDER:
                value = row[column]
                if isinstance(value, date):
                    value = value.strftime("%d/%m/%Y")
                elif isinstance(value, Decimal):
                    value = self._money(value)
                values.append(str(value) if value is not None else "Pendiente")
            values.append(lot.consulted.strftime("%d/%m/%Y %H:%M") if lot else "—")
            rows.append(values)
        return {
            "customer": self.customer_name, "kind": self.kind.currentText(),
            "tariff": f"{self.tariff_name} · {self.year.value()}",
            "headers": [COLUMNS[c] for c in OUTPUT_ORDER] + ["Fecha de consulta"],
            "rows": rows, "identities": identities,
        }

    def _show_order(self):
        self.kind.addItem("Pedido")
        self.kind.setCurrentText("Pedido")
        self.kind.setEnabled(False)
        self.order_button.hide()

    def _convert_order(self):
        if QMessageBox.question(
            self, "Convertir en pedido",
            f"¿Guardar un pedido de cliente para {self.customer_name} con las líneas actuales?\n"
            f"{self.total.text()}\nSe conserva el historial y no se reserva stock.",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        ) != QMessageBox.StandardButton.Yes:
            return
        snapshot = self._snapshot()
        snapshot["kind"] = "Pedido"
        self._persist(snapshot)

    def _save(self):
        self._persist(self._snapshot())

    def _persist(self, snapshot):
        try:
            self.service.save(self.customer_id, snapshot["kind"], snapshot["tariff"], self.total.text(), snapshot)
        except Exception as exc:
            QMessageBox.warning(self, "Guardar", f"No se pudo guardar el documento.\n{exc}")
            return
        if snapshot["kind"] == "Pedido" and self.kind.currentText() != "Pedido":
            self._show_order()
        self.saved_snapshot = snapshot
        self._recalculate()

    def _select_columns(self, destination):
        dialog = QDialog(self)
        dialog.setWindowTitle(f"Columnas para {destination}")
        layout = QVBoxLayout(dialog)
        layout.addWidget(QLabel("Selecciona las columnas que quieres incluir"))
        checks = {}
        confirm = QPushButton("Continuar")
        for column in OUTPUT_ORDER:
            check = QCheckBox(COLUMNS[column])
            check.setChecked(True)
            checks[column] = check
            layout.addWidget(check)
            check.toggled.connect(lambda: confirm.setEnabled(any(c.isChecked() for c in checks.values())))
        confirm.clicked.connect(dialog.accept)
        layout.addWidget(confirm)
        cancel = QPushButton("Cancelar")
        cancel.clicked.connect(dialog.reject)
        layout.addWidget(cancel)
        accepted = dialog.exec() == QDialog.DialogCode.Accepted
        dialog.deleteLater()
        return tuple(k for k, c in checks.items() if c.isChecked()) if accepted else ()

    def _output_rows(self):
        rows = []
        for row in range(self.table.rowCount()):
            item = self.table.item(row, 0)
            product = item.data(Qt.ItemDataRole.UserRole)
            lot = item.data(Qt.ItemDataRole.UserRole + 1)
            quantity = self.table.cellWidget(row, 1).value()
            dates = [self.table.cellWidget(row, c) for c in (4, 5)]
            rows.append([
                item.text(), self.table.item(row, 7).text(), quantity, product.price,
                self.service.amount(quantity, product.price),
                *[e.date().toPython() if e.date() != e.minimumDate() else None for e in dates],
                self.table.item(row, 6).text(), product.distributor_code or "—", product.price_kg,
                lot.available if lot else None,
            ])
        return rows

    def _preview(self):
        columns = self._select_columns("correo")
        if not columns:
            return
        kind = self.kind.currentText()
        dialog = QDialog(self)
        dialog.setWindowTitle("Vista previa del correo")
        dialog.resize(min(1200, self.screen().availableGeometry().width() - 32), 560)
        layout = QVBoxLayout(dialog)
        layout.addWidget(QLabel("Para"))
        recipient = QLineEdit(self.email)
        layout.addWidget(recipient)
        layout.addWidget(QLabel("Asunto"))
        subject = QLineEdit(f"{kind} de suministro · {self.customer_name}")
        layout.addWidget(subject)
        parts = [
            "<p>Buenos días,</p>",
            f"<p><b>{kind} de suministro para {escape(self.customer_name)}</b></p>",
            '<table width="100%" cellspacing="0" cellpadding="6" border="1" '
            'style="border-collapse:collapse; border-color:#cbd5e1"><tr>',
        ]
        for column in columns:
            parts.append(f'<th bgcolor="#17365c" style="color:white">{escape(COLUMNS[column])}</th>')
        parts.append("</tr>")
        for index, row in enumerate(self._output_rows()):
            parts.append("<tr>")
            for column in columns:
                value = row[column]
                if value is None:
                    value = "Precio pendiente" if column in (3, 9) else "Pendiente"
                elif isinstance(value, date):
                    value = value.strftime("%d/%m/%Y")
                elif isinstance(value, Decimal):
                    value = self._money(value)
                if column == 10 and row[column] is not None:
                    lot = self.table.item(index, 0).data(Qt.ItemDataRole.UserRole + 1)
                    value = f"{value} env. · {lot.consulted:%d/%m/%Y %H:%M}"
                align = "right" if column in (2, 3, 4, 9, 10) else "left"
                color = "#f1f5f9" if index % 2 else "#ffffff"
                parts.append(f'<td bgcolor="{color}" style="color:#17365c" align="{align}">'
                             f'{escape(str(value)) or "—"}</td>')
            parts.append("</tr>")
        parts.append("</table>")
        if 4 in columns:
            parts.append(f'<p align="right"><b>{escape(self.total.text())}</b></p>')
        if any(c in columns for c in (3, 4, 9)):
            parts.append("<p>Importes sin impuestos ni transporte.</p>")
        parts.append("<p>Disponibilidad orientativa, sin reserva de existencias.</p><p>Un saludo.</p>")
        body = QTextEdit()
        body.setAcceptRichText(False)
        body.setHtml("".join(parts))
        layout.addWidget(body)

        def open_draft():
            try:
                RecipeMailService().open_text_draft(
                    recipients=[recipient.text()], subject=subject.text(), body=body.toPlainText(),
                    html_document=body.toHtml(),
                )
            except (ValueError, RuntimeError, OSError) as exc:
                QMessageBox.warning(dialog, "Abrir borrador", str(exc))
                return
            dialog.accept()

        draft = QPushButton("Abrir borrador en el nuevo Outlook")
        draft.setAutoDefault(False)
        draft.clicked.connect(open_draft)
        layout.addWidget(draft)
        close = QPushButton("Cerrar")
        close.clicked.connect(dialog.reject)
        layout.addWidget(close)
        dialog.exec()
        dialog.deleteLater()

    def _export_excel(self):
        self._recalculate()
        if not self.excel_button.isEnabled():
            return
        columns = self._select_columns("Excel")
        if not columns:
            return
        rows = self._output_rows()
        path, _ = QFileDialog.getSaveFileName(self, "Exportar a Excel", self.kind.currentText().lower().replace("ó", "o") + ".xlsx", "Excel (*.xlsx)")
        if not path:
            return
        if Path(path).suffix.lower() != ".xlsx":
            path += ".xlsx"
        try:
            export_forecast_excel(path, self.customer_name, self.tariff_name, self.year.value(), rows, self.kind.currentText(), columns)
        except Exception as exc:
            QMessageBox.warning(self, "Exportar a Excel", f"No se pudo guardar el Excel.\n{exc}")
            return
        QMessageBox.information(self, "Exportar a Excel", f"Excel guardado en:\n{path}")

    def reject(self):
        if self.saved_snapshot and self.excel_button.isEnabled() and self._snapshot() == self.saved_snapshot:
            super().reject()
            return
        if self.table.rowCount() and QMessageBox.question(
            self, "Cerrar borrador", "Hay cambios sin guardar. ¿Descartarlos y cerrar?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        ) != QMessageBox.StandardButton.Yes:
            return
        super().reject()


class ForecastHistoryTab(QWidget):
    def __init__(self):
        super().__init__()
        self.service = CustomerForecastService()
        layout = QVBoxLayout(self)
        ribbon = QHBoxLayout()
        ribbon.setSpacing(6)
        icons = Path(__file__).resolve().parents[3] / "assets" / "icons"

        def action(label, icon, ink, background, hover):
            button = QPushButton(QIcon(str(icons / icon)), label)
            button.setIconSize(QSize(15, 15))
            button.setFixedHeight(28)
            button.setStyleSheet(f"""
                QPushButton {{ background: {background}; color: {ink}; border: 1px solid {hover};
                    border-radius: 5px; padding: 0 9px; font-size: 12px; font-weight: 600; }}
                QPushButton:hover {{ background: {hover}; }}
                QPushButton:focus {{ border-color: {ink}; }}
                QPushButton:disabled {{ background: #f1f5f9; color: #64748b; border-color: #e2e8f0; }}
            """)
            button.setEnabled(False)
            ribbon.addWidget(button)
            return button

        self.new_button = action("Nuevo", "plus.svg", "#166534", "#dcfce7", "#86efac")
        self.edit_button = action("Editar", "movement-edit-navy.svg", "#1e40af", "#dbeafe", "#93c5fd")
        self.delete_button = action("Eliminar", "trash.svg", "#991b1b", "#fee2e2", "#fca5a5")
        ribbon.addStretch()
        layout.addLayout(ribbon)
        self.message = QLabel("Selecciona un cliente.")
        layout.addWidget(self.message)
        self.table = QTableWidget(0, 5)
        self.table.setHorizontalHeaderLabels(["Guardado", "Tipo", "Tarifa", "Líneas", "Importe"])
        self.table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.ResizeToContents)
        self.table.verticalHeader().hide()
        self.table.setAlternatingRowColors(True)
        self.edit_button.clicked.connect(lambda: self._open(self.table.currentRow(), 0))
        self.delete_button.clicked.connect(self._delete_selected)
        self.table.itemSelectionChanged.connect(self._update_actions)
        self.table.cellDoubleClicked.connect(self._open)
        layout.addWidget(self.table)

    def _update_actions(self):
        selected = bool(self.table.selectedItems())
        self.edit_button.setEnabled(selected)
        self.delete_button.setEnabled(selected)

    def load_customer(self, customer):
        self.new_button.setEnabled(customer is not None)
        self.message.show()
        self.customer = customer
        self.table.setRowCount(0)
        if customer is None:
            self.message.setText("Selecciona un cliente.")
            return
        try:
            records = self.service.history(customer.cliente_id)
        except Exception as exc:
            self.message.setText(f"No se pudo consultar el historial. {exc}")
            return
        self.message.setText("Este cliente no tiene documentos guardados.")
        self.message.setVisible(not records)
        self.table.setRowCount(len(records))
        for row, record in enumerate(records):
            values = (record.fecha.strftime("%d/%m/%Y %H:%M"), record.tipo, record.tarifa,
                      str(record.lineas), record.total)
            for column, value in enumerate(values):
                self.table.setItem(row, column, QTableWidgetItem(value))
            self.table.item(row, 0).setData(Qt.ItemDataRole.UserRole, record.contenido)

            self.table.item(row, 0).setData(Qt.ItemDataRole.UserRole + 1, record.id)

    def _delete_selected(self):
        if not self.table.selectedItems():
            return
        row = self.table.currentRow()
        item = self.table.item(row, 0)
        description = " · ".join(self.table.item(row, c).text() for c in (1, 0, 4))
        if QMessageBox.question(
            self, "Eliminar versión",
            f"{self.customer.cliente_nombre_comercial} · {description}\n"
            "¿Eliminar definitivamente esta versión del historial?",
            QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            QMessageBox.StandardButton.No,
        ) != QMessageBox.StandardButton.Yes:
            return
        try:
            self.service.delete_version(self.customer.cliente_id, item.data(Qt.ItemDataRole.UserRole + 1))
        except Exception as exc:
            QMessageBox.warning(self, "Eliminar versión", str(exc))
        self.load_customer(self.customer)

    def _open(self, row, column):
        dialog = CustomerForecastDialog(self.customer, self, service=self.service)
        try:
            snapshot = json.loads(self.table.item(row, 0).data(Qt.ItemDataRole.UserRole))
            dialog.restore(snapshot)
        except (KeyError, ValueError, TypeError, ArithmeticError, IndexError) as exc:
            QMessageBox.warning(self, "Historial", f"No se pudo recuperar el documento.\n{exc}")
        else:
            dialog.exec()
            self.load_customer(self.customer)
        finally:
            dialog.deleteLater()

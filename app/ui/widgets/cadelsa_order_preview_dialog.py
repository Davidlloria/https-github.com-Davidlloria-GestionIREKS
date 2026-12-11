from PySide6.QtCore import QDate
from PySide6.QtWidgets import (
    QAbstractItemView, QDateEdit, QDialog, QDialogButtonBox, QHeaderView,
    QLabel, QTableWidget, QTableWidgetItem, QVBoxLayout,
)

from app.services.cadelsa_order_import_service import CadelsaPreview


class CadelsaOrderPreviewDialog(QDialog):
    def __init__(self, preview: CadelsaPreview, parent=None) -> None:
        super().__init__(parent)
        self.setWindowTitle("Importar pedido CADELSA LZA")
        self.resize(1000, 640)
        layout = QVBoxLayout(self)
        layout.addWidget(QLabel("Selecciona la fecha del pedido. Se asignará un número interno al guardar."))
        if preview.source_ref.startswith("CADELSA-XLSX:"):
            layout.addWidget(QLabel("Todas las líneas del Excel se guardarán en un solo pedido."))
        self.order_date = QDateEdit(QDate.currentDate())
        self.order_date.setCalendarPopup(True)
        self.order_date.setDisplayFormat("dd/MM/yyyy")
        layout.addWidget(self.order_date)
        table = QTableWidget(len(preview.lines), 7)
        self.table = table
        table.setHorizontalHeaderLabels(["Ref. IGSA", "Ref. producto", "Producto", "Unidades", "Kg/envase", "Total kg", "Incidencia"])
        table.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.ResizeToContents)
        table.horizontalHeader().setSectionResizeMode(2, QHeaderView.ResizeMode.Stretch)
        for index, row in enumerate(preview.lines):
            weight = row.source.weight_kg
            values = [row.source.code, row.reference, row.name or row.source.description,
                      f"{row.source.units:g}", f"{weight:g}" if weight is not None else "",
                      f"{row.source.units * weight:g}" if weight is not None else "", row.issue]
            for column, value in enumerate(values):
                table.setItem(index, column, QTableWidgetItem(value))
        layout.addWidget(table)
        known_weights = [row.source.units * row.source.weight_kg
                         for row in preview.lines if row.source.weight_kg is not None]
        if len(known_weights) == len(preview.lines):
            summary = f"{len(preview.lines)} líneas · Total: {sum(known_weights):g} kg"
        else:
            summary = f"{len(preview.lines)} líneas · Total de kg pendiente de verificar"
        layout.addWidget(QLabel(summary))
        has_issues = not preview.lines or any(row.issue for row in preview.lines)
        if has_issues:
            message = QLabel("Revisa las incidencias de las líneas y vuelve a importar.")
            message.setWordWrap(True)
            layout.addWidget(message)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Cancel)
        buttons.button(QDialogButtonBox.StandardButton.Cancel).setText("Cancelar")
        self.save_button = buttons.addButton("Guardar pedido", QDialogButtonBox.ButtonRole.AcceptRole)
        self.save_button.setEnabled(not has_issues)
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

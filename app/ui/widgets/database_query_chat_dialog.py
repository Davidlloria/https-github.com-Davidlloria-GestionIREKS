from __future__ import annotations

import math
import re
import threading
import unicodedata

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import (
    QAbstractItemView, QDialog, QHBoxLayout, QLabel, QLineEdit, QListWidget, QPlainTextEdit,
    QPushButton, QSplitter, QTableWidget, QTableWidgetItem, QVBoxLayout,
)

from app.services.database_query_chat_service import SUMMARY_CELL, DatabaseChatReply, DatabaseQueryChatService


_SUMMARY_UNIT = re.compile(
    r"^\s+(?P<unit>euros?\s+por\s+(?:kilo|kg)|kilogramos?|kilos?|kg|euros?|"
    r"unidades?|por\s+ciento|litros?|gramos?)\b",
    re.IGNORECASE,
)
_SPELLED_UNITS = {
    "kg": {"kg", "kilo", "kilos", "kilogramo", "kilogramos"},
    "€": {"euro", "euros"},
    "€/kg": {"euro por kilo", "euros por kilo", "euro por kg", "euros por kg"},
    "ud.": {"unidad", "unidades"},
    "%": {"por ciento"},
}
_NAME_HEADERS = {"nombre", "nombres", "cliente", "clientes", "producto", "productos", "descripcion", "descripción"}
_READABLE_HEADERS = {
    "codigo": "Código",
    "codigo producto": "Código",
    "codigo distribuidor": "Código del distribuidor",
    "nombre producto": "Nombre del producto",
    "nombre del producto": "Nombre del producto",
    "nombre cliente": "Nombre del cliente",
    "nombre del cliente": "Nombre del cliente",
    "kilos totales": "Kilos totales",
    "kg totales": "Kilos totales",
    "anio": "Año",
}


def _readable_header(header: str) -> str:
    label = " ".join(header.replace("_", " ").split())
    return _READABLE_HEADERS.get(label.casefold(), label[:1].upper() + label[1:])


def _result_number_format(header: str) -> tuple[str, bool]:
    normalized = unicodedata.normalize("NFKD", header.casefold())
    normalized = "".join(char for char in normalized if not unicodedata.combining(char)).replace("_", " ")
    tokens = re.findall(r"[a-z]+", normalized)
    words = set(tokens)
    if tokens and (
        tokens[0] in {"codigo", "cod", "id", "referencia", "ref", "cif", "nif", "cp", "anio", "ano", "ejercicio", "mes"}
        or tokens[-1] in {"codigo", "id", "referencia"}
    ):
        return "", True
    if "%" in header or words & {"porcentaje", "pct", "percent"}:
        return "%", False
    if re.search(r"(?:€|euros?|eur)\s*/\s*kg\b|\b(?:precio|euros?|eur)\s+(?:por\s+)?(?:kg|kilos?)\b", normalized):
        return "€/kg", False
    if "€" in header or words & {"euro", "euros", "eur", "importe", "importes"}:
        return "€", False
    if words & {"kg", "kilo", "kilos", "kilogramo", "kilogramos"}:
        return "kg", False
    if words & {"unidad", "unidades", "uds", "ud"}:
        return "ud.", False
    return "", False


def _format_result_number(value: int | float, unit: str, keep_literal: bool) -> str:
    if keep_literal or (isinstance(value, float) and not math.isfinite(value)):
        return str(value)
    formatted = f"{value:,}.00" if isinstance(value, int) else f"{value:,.2f}"
    formatted = formatted.translate(str.maketrans(",.", ".,"))
    return f"{formatted} {unit}" if unit else formatted


def _result_text(value, number_format: tuple[str, bool]) -> str:
    if type(value) in (int, float):
        return _format_result_number(value, *number_format)
    return "" if value is None else str(value)


class DatabaseQueryChatDialog(QDialog):
    _answered = Signal(object)

    def __init__(self, parent=None, *, service: DatabaseQueryChatService | None = None):
        super().__init__(parent)
        self._service = service or DatabaseQueryChatService()
        self._history: list[tuple[str, DatabaseChatReply]] = []
        self.setWindowTitle("Consultas a la base de datos")
        self.resize(850, 560)

        intro = QLabel("Pregunta sobre clientes, ventas o productos. Ollama local · Solo lectura")
        self.transcript = QListWidget()
        self.transcript.setWordWrap(True)
        self.transcript.setResizeMode(QListWidget.ResizeMode.Adjust)
        self.transcript.setStyleSheet("""
            QListWidget {
                background-color: #ffffff;
                color: #172b45;
                selection-background-color: #dbeafe;
                selection-color: #172b45;
            }
            QListWidget::item { color: #172b45; padding: 6px 8px; }
            QListWidget::item:selected,
            QListWidget::item:selected:!active {
                background-color: #dbeafe;
                color: #172b45;
            }
        """)
        self.transcript.currentRowChanged.connect(self._show_turn)
        self.results = QTableWidget()
        self.results.setEditTriggers(QAbstractItemView.EditTrigger.NoEditTriggers)
        self.results.setAlternatingRowColors(True)
        self.results.horizontalHeader().setStretchLastSection(True)
        splitter = QSplitter(Qt.Orientation.Vertical)
        splitter.addWidget(self.transcript)
        splitter.addWidget(self.results)
        splitter.setSizes([210, 280])

        self.question = QLineEdit()
        self.question.setAccessibleName("Pregunta")
        self.question.setPlaceholderText("Ej. ¿Qué clientes compraron más kilos en 2026?")
        self.question.setMaxLength(1500)
        self.question.returnPressed.connect(self._send)
        self.send_button = QPushButton("Enviar")
        self.send_button.clicked.connect(self._send)
        self.status = QLabel()
        self.status.setTextFormat(Qt.TextFormat.PlainText)
        self.status.setWordWrap(True)
        self.sql = QPlainTextEdit()
        self.sql.setReadOnly(True)
        self.sql.setMaximumHeight(100)
        self.sql.hide()
        self.sql_button = QPushButton("Ver SQL")
        self.sql_button.setCheckable(True)
        self.sql_button.setEnabled(False)
        self.sql_button.toggled.connect(self.sql.setVisible)
        result_status = QHBoxLayout()
        result_status.addWidget(self.status, 1)
        result_status.addWidget(self.sql_button)
        controls = QHBoxLayout()
        controls.addWidget(self.question, 1)
        controls.addWidget(self.send_button)

        layout = QVBoxLayout(self)
        layout.addWidget(intro)
        layout.addWidget(splitter, 1)
        layout.addLayout(result_status)
        layout.addWidget(self.sql)
        layout.addLayout(controls)
        self._answered.connect(self._receive, Qt.ConnectionType.QueuedConnection)

    def _send(self) -> None:
        question = self.question.text().strip()
        if not question or not self.send_button.isEnabled():
            return
        history = tuple((text, reply.context) for text, reply in self._history if reply.context)
        self.question.clear()
        self.send_button.setEnabled(False)
        self.transcript.addItem(f"Tú: {question}\nOllama: Consultando…")
        self.transcript.setCurrentRow(self.transcript.count() - 1)

        def run() -> None:
            try:
                reply = self._service.ask(question, history[-4:])
            except Exception:
                reply = DatabaseChatReply("No se pudo completar la consulta.")
            self._answered.emit((question, reply))

        threading.Thread(target=run, name="database-query-chat", daemon=True).start()

    def _receive(self, turn: tuple[str, DatabaseChatReply]) -> None:
        self._history.append(turn)
        question, reply = turn
        index = len(self._history) - 1
        self.transcript.item(index).setText(f"Tú: {question}\nOllama: {self._summary_text(reply)}")
        self.transcript.setCurrentRow(index)
        self._show_turn(index)
        self.send_button.setEnabled(True)
        self.question.setFocus()

    @staticmethod
    def _summary_text(reply: DatabaseChatReply) -> str:
        fallback = "No pude redactar un resumen fiable. Puedes consultar los resultados en la tabla." if reply.rows else reply.message
        if not reply.summary_template:
            return fallback

        mismatched_unit = False

        def cell_text(reference: re.Match[str]) -> str:
            nonlocal mismatched_unit
            row_index = int(reference[1]) - 1
            column_index = int(reference[2]) - 1
            value = reply.rows[row_index][column_index]
            unit, keep_literal = _result_number_format(reply.columns[column_index])
            following = _SUMMARY_UNIT.match(reply.summary_template[reference.end():])
            if type(value) in (int, float) and following:
                written_unit = " ".join(following["unit"].lower().split())
                if written_unit not in _SPELLED_UNITS.get(unit, ()):
                    mismatched_unit = True
                else:
                    # Preserve the displayed precision and let the phrase supply the unit.
                    return _format_result_number(value, unit, keep_literal).removesuffix(f" {unit}")
            return _result_text(value, (unit, keep_literal))

        text = SUMMARY_CELL.sub(cell_text, reply.summary_template)
        return fallback if mismatched_unit else text

    def _show_turn(self, index: int) -> None:
        self.results.clear()
        self.results.setRowCount(0)
        self.results.setColumnCount(0)
        self.sql.clear()
        self.sql_button.setEnabled(False)
        self.sql_button.setChecked(False)
        if not 0 <= index < len(self._history):
            self.status.setText("Consultando…" if index >= 0 else "")
            return
        _, reply = self._history[index]
        self.status.setText(reply.message)
        self.sql.setPlainText(reply.sql)
        self.sql_button.setEnabled(bool(reply.sql))
        self.results.setColumnCount(len(reply.columns))
        self.results.setHorizontalHeaderLabels([_readable_header(column) for column in reply.columns])
        self.results.setRowCount(len(reply.rows))
        formats = [_result_number_format(header) for header in reply.columns]
        name_columns = {
            index for index, (header, (unit, keep_literal)) in enumerate(zip(reply.columns, formats))
            if not unit and not keep_literal
            and _NAME_HEADERS.intersection(re.findall(r"[^\W\d_]+", header.lower()))
            and any(isinstance(row[index], str) and row[index] for row in reply.rows)
        }
        for row_index, row in enumerate(reply.rows):
            for column_index, value in enumerate(row):
                item = QTableWidgetItem()
                item.setText(_result_text(value, formats[column_index]))
                if type(value) in (int, float):
                    item.setTextAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
                if column_index in name_columns:
                    item.setToolTip(item.text())
                self.results.setItem(row_index, column_index, item)
        for column_index in name_columns:
            self.results.resizeColumnToContents(column_index)
            width = self.results.columnWidth(column_index)
            self.results.setColumnWidth(column_index, max(340, min(width, 500)))

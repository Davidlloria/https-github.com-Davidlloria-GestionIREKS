from __future__ import annotations

import threading

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import (
    QAbstractItemView, QDialog, QHBoxLayout, QLabel, QLineEdit, QListWidget, QPlainTextEdit,
    QPushButton, QSplitter, QTableWidget, QTableWidgetItem, QVBoxLayout,
)

from app.services.database_query_chat_service import DatabaseChatReply, DatabaseQueryChatService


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
        self.transcript.item(index).setText(f"Tú: {question}\nOllama: {reply.message}")
        self.transcript.setCurrentRow(index)
        self._show_turn(index)
        self.send_button.setEnabled(True)
        self.question.setFocus()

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
        self.results.setHorizontalHeaderLabels(reply.columns)
        self.results.setRowCount(len(reply.rows))
        for row_index, row in enumerate(reply.rows):
            for column_index, value in enumerate(row):
                item = QTableWidgetItem()
                if value is not None:
                    item.setData(Qt.ItemDataRole.DisplayRole, value)
                self.results.setItem(row_index, column_index, item)

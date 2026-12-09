import json
import os
import sqlite3
from contextlib import closing
from time import monotonic, sleep
from types import SimpleNamespace

import pytest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from PySide6.QtCore import Qt
from PySide6.QtWidgets import QApplication

from app.services.database_query_chat_service import DatabaseChatReply, DatabaseQueryChatService
from app.ui.widgets.database_query_chat_dialog import DatabaseQueryChatDialog


@pytest.fixture
def database(tmp_path):
    path = tmp_path / "test.sqlite"
    with closing(sqlite3.connect(path)) as connection:
        connection.executescript("""
            CREATE TABLE clientes(cliente_id, cliente_codigo_distribuidor, cliente_nombre_comercial,
                cliente_direccion_isla_id, cliente_actividad, cliente_tipo, activo, cliente_email);
            CREATE TABLE islas(isla_id, isla_nombre);
            CREATE TABLE ventas_clientes_raw(cliente_id, articulo_id, anio, mes, kg, euros, unidades,
                articulo_codigo_origen, articulo_descripcion_origen);
            CREATE TABLE productos_ireks(articulo_id, articulo_referencia,
                articulo_descripcion, categoria, articulo_status_activo);
            INSERT INTO islas VALUES ('l', 'Lanzarote');
            INSERT INTO clientes VALUES ('c', '007', 'Panadería', 'l', 'Pan', 'cliente', 1, 'privado@example.test');
            INSERT INTO productos_ireks VALUES ('p', 'PR-1', 'Harina', 'Pan', 1);
            INSERT INTO ventas_clientes_raw VALUES ('c', 'p', 2026, 1, 10, 30, 1, 'S1', 'Harina'),
                ('c', 'p', 2026, 2, -2, -6, -1, 'S1', 'Harina');
        """)
    return path


def _ask(database, sql, clarification="", history=(), summary=None, question="¿Y en Lanzarote?"):
    prompts = []

    def generate(prompt, *, schema, **_kwargs):
        prompts.append(prompt)
        if {"frase", "enfoque"} & schema["properties"].keys():
            return SimpleNamespace(ok=summary is not None, text=json.dumps(summary))
        return SimpleNamespace(ok=True, text=json.dumps({"sql": sql, "aclaracion": clarification}))

    ai = SimpleNamespace(model="qwen3.5:4b", generate_json=generate)
    return DatabaseQueryChatService(database, ai).ask(question, history), prompts


def test_free_query_joins_customers_sales_and_products(database):
    reply, prompts = _ask(database, """
        WITH totales AS (
            SELECT c.nombre, p.descripcion, SUM(v.kg) AS kilos
            FROM consulta_ventas v JOIN consulta_clientes c USING (cliente_id)
            JOIN consulta_productos p USING (articulo_id)
            WHERE c.isla = 'Lanzarote' AND v.anio = 2026
            GROUP BY c.cliente_id, p.articulo_id
        ) SELECT * FROM totales
    """, history=(("Ventas de 2026", "SELECT anio FROM consulta_ventas WHERE anio = 2026"),))
    assert reply.columns == ("nombre", "descripcion", "kilos")
    assert reply.rows == (("Panadería", "Harina", 8),)
    assert "Ventas de 2026" in prompts[0]
    assert "privado@example.test" not in prompts[0]
    count, _ = _ask(database, "SELECT count(*) FROM consulta_clientes")
    assert count.rows == ((1,),)


@pytest.mark.parametrize("sql", [
    "SELECT cliente_email FROM clientes",
    "SELECT count(*) FROM clientes",
    "SELECT sql FROM sqlite_temp_master",
    "WITH consulta_clientes AS (SELECT cliente_nombre_comercial FROM main.clientes) SELECT * FROM consulta_clientes",
    "SELECT load_extension('fake')",
    "SELECT * FROM consulta_clientes; DELETE FROM clientes",
    "WITH datos AS (SELECT 1) UPDATE clientes SET activo = 0",
    "ATTACH DATABASE ':memory:' AS other",
])
def test_query_cannot_access_other_data_or_write(database, sql):
    reply, _ = _ask(database, sql)
    assert not reply.columns
    assert not reply.sql
    with closing(sqlite3.connect(database)) as connection:
        assert connection.execute("SELECT activo FROM clientes").fetchall() == [(1,)]


def test_query_limits_results_and_accepts_clarification(database):
    with closing(sqlite3.connect(database)) as connection:
        connection.executemany("INSERT INTO ventas_clientes_raw (kg) VALUES (?)", [(1,)] * 205)
        connection.commit()
    reply, _ = _ask(database, "SELECT kg FROM consulta_ventas")
    assert len(reply.rows) == 200
    assert "Acota" in reply.message
    clarification, _ = _ask(database, "", "¿De qué año?")
    assert clarification.message == "¿De qué año?"
    assert not clarification.columns


@pytest.mark.parametrize("template, accepted", [
    ("El ajuste registrado fue de [F2C1].", True),
    ("El ajuste registrado fue de [F3C1].", False),
    ("El ajuste registrado fue de [F1C2].", False),
    ("[F1C1]", False),
    ("El ajuste de [F2C1] se compara con 999 kg.", False),
    ("El ajuste de [F2C1] fue de noventa kilos.", False),
    ("El ajuste de [F2C1] supera ² medidas.", False),
])
def test_summary_only_uses_cells_returned_by_sqlite(database, template, accepted):
    reply, prompts = _ask(database, "SELECT kg FROM consulta_ventas ORDER BY kg DESC", summary={"frase": template})
    assert reply.rows == ((10,), (-2,))
    assert reply.summary_template == (template if accepted else "")
    assert '"F2C1": -2' in prompts[1]
    text = DatabaseQueryChatDialog._summary_text(reply)
    if accepted:
        assert text == "El ajuste registrado fue de -2,00 kg."
    else:
        assert "No pude redactar" in text


def test_empty_results_do_not_request_a_summary(database):
    reply, prompts = _ask(database, "SELECT kg FROM consulta_ventas WHERE anio = 1900")
    assert not reply.rows
    assert len(prompts) == 1
    assert DatabaseQueryChatDialog._summary_text(reply) == "La consulta no devolvió filas."


def test_summary_uses_written_unit_once_and_rejects_wrong_units():
    columns, rows = ("kilos netos",), ((8,),)
    assert DatabaseQueryChatDialog._summary_text(DatabaseChatReply(
        "Una fila", columns, rows, summary_template="El total es de [F1C1] kilos netos.",
    )) == "El total es de 8,00 kilos netos."
    assert DatabaseQueryChatDialog._summary_text(DatabaseChatReply(
        "Una fila", columns, rows, summary_template="El total es de [F1C1] euros.",
    )).startswith("No pude redactar")


@pytest.mark.parametrize("summary", [None, {"enfoque": "compras"}])
def test_ranked_customer_summary_keeps_row_limit_notice_below_table(database, summary):
    with closing(sqlite3.connect(database)) as connection:
        connection.executemany(
            "INSERT INTO clientes (cliente_id, cliente_nombre_comercial) VALUES (?, ?)",
            [(str(i), f"Cliente {i}") for i in range(1, 205)],
        )
        connection.executemany(
            "INSERT INTO ventas_clientes_raw (cliente_id, anio, kg) VALUES (?, 2026, ?)",
            [(str(i), i + 9756.5) for i in range(1, 205)],
        )
        connection.commit()
    question = "¿Qué clientes compraron más kilos en 2026?"
    reply, prompts = _ask(database, """
        SELECT c.nombre AS cliente, SUM(v.kg) AS kilos_totales
        FROM consulta_ventas v JOIN consulta_clientes c USING (cliente_id)
        WHERE v.anio = 2026 GROUP BY c.cliente_id ORDER BY kilos_totales DESC
    """, summary=summary, question=question)
    assert "Primeras filas (cliente, kilos)" in prompts[1]
    assert len(reply.rows) == 200
    app = QApplication.instance() or QApplication([])
    dialog = DatabaseQueryChatDialog()
    try:
        dialog.transcript.addItem("Consultando")
        dialog._receive((question, reply))
        assert dialog.results.columnWidth(0) >= 340
        transcript = dialog.transcript.item(0).text()
        for row_index in range(3):
            name = dialog.results.item(row_index, 0).text()
            weight = dialog.results.item(row_index, 1).text()
            assert f"{name} con {weight}" in transcript
        assert "200 filas" not in transcript
        assert "200 filas" in dialog.status.text()
    finally:
        dialog.close()


def test_product_ranking_resolves_names_without_counting_catalog_duplicates(database):
    with closing(sqlite3.connect(database)) as connection:
        connection.executescript("""
            INSERT INTO productos_ireks VALUES ('p', 'PR-1', 'Harina', 'Pan', 1);
            INSERT INTO ventas_clientes_raw VALUES
                ('c', '', 2026, 3, 7, 0, 0, ' pr-1 ', ''),
                ('c', '', 2026, 3, 9.5, 0, 0, 'PR-2', 'Mezcla de centeno'),
                ('c', '', 2026, 3, 2, 0, 0, 'PR-3', ''),
                ('c', 'p', 2025, 3, 200, 0, 0, 'PR-1', 'Harina');
        """)
    reply, prompts = _ask(database, """
        SELECT articulo_codigo_origen AS producto, SUM(kg) AS kilos_totales
        FROM consulta_ventas WHERE anio = 2026
        GROUP BY articulo_codigo_origen ORDER BY kilos_totales DESC
    """, summary={"enfoque": "compras"}, question="¿Qué productos se vendieron mas en 2026?")
    assert reply.columns == ("codigo_producto", "nombre_producto", "kilos_totales")
    assert reply.rows == (
        ("PR-1", "Harina", 15), ("PR-2", "Mezcla de centeno", 9.5), ("PR-3", "Sin descripción", 2),
    )
    assert "Primeras filas (producto, kilos)" in prompts[1]
    assert "Harina con 15,00 kg" in DatabaseQueryChatDialog._summary_text(reply)
    app = QApplication.instance() or QApplication([])
    dialog = DatabaseQueryChatDialog()
    try:
        dialog.transcript.addItem("Consultando")
        dialog._receive(("Productos vendidos", reply))
        assert [dialog.results.horizontalHeaderItem(i).text() for i in range(3)] == [
            "Código", "Nombre del producto", "Kilos totales",
        ]
        assert dialog.results.columnWidth(1) >= 340
        assert dialog.results.columnWidth(1) > dialog.results.columnWidth(0)
        assert dialog.results.item(1, 1).toolTip() == "Mezcla de centeno"
    finally:
        dialog.close()


def test_chat_keeps_turns_and_tables_after_reopening():
    app = QApplication.instance() or QApplication([])
    calls = []

    def ask(question, history):
        calls.append((question, history))
        return DatabaseChatReply(
            "Una fila",
            ("kilos_totales", "importe_por_mes", "precio_kg", "variación (%)", "unidades", "año", "codigo", "nota"),
            ((9756.5 * len(calls), -1204.5, 1.25, 15.5, 4, 2026, "007", None),),
            context="consulta anterior",
            summary_template="Se registraron [F1C1] con un importe de [F1C2].",
        )

    dialog = DatabaseQueryChatDialog(service=SimpleNamespace(ask=ask))
    try:
        dialog.show()
        for question in ("¿Cuántos kilos?", "¿Y el año anterior?"):
            dialog.question.setText(question)
            dialog.send_button.click()
            deadline = monotonic() + 3
            while not dialog.send_button.isEnabled() and monotonic() < deadline:
                app.processEvents()
                sleep(0.01)
            assert dialog.send_button.isEnabled()
        assert calls[1][1] == (("¿Cuántos kilos?", "consulta anterior"),)
        dialog.close()
        dialog.show()
        assert dialog.transcript.count() == 2
        dialog.transcript.setCurrentRow(0)
        assert "¿Cuántos kilos?" in dialog.transcript.item(0).text()
        assert "Se registraron 9.756,50 kg con un importe de -1.204,50 €." in dialog.transcript.item(0).text()
        assert dialog.results.horizontalHeaderItem(1).text() == "Importe por mes"
        assert [dialog.results.item(0, index).text() for index in range(8)] == [
            "9.756,50 kg", "-1.204,50 €", "1,25 €/kg", "15,50 %", "4,00 ud.", "2026", "007", "",
        ]
        for index in range(6):
            assert dialog.results.item(0, index).textAlignment() & Qt.AlignmentFlag.AlignRight
        dialog.transcript.setCurrentRow(1)
        assert dialog.results.item(0, 0).text() == "19.513,00 kg"
    finally:
        dialog.close()

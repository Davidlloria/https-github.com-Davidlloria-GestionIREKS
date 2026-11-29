from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from time import monotonic
from uuid import uuid4

from app.core.config import DB_PATH
from app.services.local_ai_service import LocalAIService


# The projections and the authorizer share the same column allowlist.
_CUSTOMER_COLUMNS = {
    "cliente_id": "cliente_id",
    "cliente_codigo_distribuidor": "codigo_distribuidor",
    "cliente_nombre_comercial": "nombre",
    "cliente_direccion_isla_id": "isla_id",
    "cliente_actividad": "actividad",
    "cliente_tipo": "tipo",
    "activo": "activo",
}
_ISLAND_COLUMNS = {"isla_id": "isla_id", "isla_nombre": "nombre"}
_VIEWS = {
    "consulta_ventas": ("ventas_clientes_raw", {
        field: field for field in (
            "cliente_id", "articulo_id", "anio", "mes", "kg", "euros", "unidades",
            "articulo_codigo_origen", "articulo_descripcion_origen",
        )
    }),
    "consulta_productos": ("productos_ireks", {
        "articulo_id": "articulo_id", "articulo_referencia": "referencia",
        "articulo_descripcion": "descripcion", "categoria": "categoria",
        "articulo_status_activo": "activo",
    }),
}
_FUNCTIONS = frozenset({
    "abs", "avg", "coalesce", "count", "date", "glob", "group_concat", "ifnull",
    "length", "like", "lower", "ltrim", "max", "min", "nullif", "replace",
    "round", "row_number", "rank", "dense_rank", "lag", "lead",
    "rtrim", "strftime", "substr", "sum", "total", "trim", "upper",
})
_RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {"sql": {"type": "string"}, "aclaracion": {"type": "string"}},
    "required": ["sql", "aclaracion"],
    "additionalProperties": False,
}
_SUMMARY_SCHEMA = {
    "type": "object",
    "properties": {
        "filas": {"type": "array", "items": {"type": "integer"}, "minItems": 1, "maxItems": 3},
        "columnas": {"type": "array", "items": {"type": "integer"}, "minItems": 1, "maxItems": 3},
    },
    "required": ["filas", "columnas"],
    "additionalProperties": False,
}
_ROW_LIMIT = 200
_SQL_LIMIT = 8000
_SUMMARY_INPUT_LIMIT = 4200


@dataclass(frozen=True)
class DatabaseChatReply:
    message: str
    columns: tuple[str, ...] = ()
    rows: tuple[tuple, ...] = ()
    sql: str = ""
    context: str = ""
    summary_rows: tuple[int, ...] = ()
    summary_columns: tuple[int, ...] = ()


class DatabaseQueryChatService:
    def __init__(self, db_path: Path = DB_PATH, local_ai: LocalAIService | None = None):
        self._db_path = db_path
        self._local_ai = local_ai

    def ask(self, question: str, history: tuple[tuple[str, str], ...] = ()) -> DatabaseChatReply:
        ai = self._local_ai or LocalAIService(timeout=60, follow_redirects=False)
        if ai.model.lower().endswith(("-cloud", ":cloud")):
            return DatabaseChatReply("Selecciona un modelo local de Ollama en Configuración.")
        prompt = f"""Traduce una pregunta sobre GestionIREKS a una sola consulta SELECT de SQLite.
Fecha de hoy: {date.today().isoformat()}. Devuelve JSON con sql y aclaracion.
Usa solo estas vistas, con estos nombres y columnas:
- consulta_clientes(cliente_id, codigo_distribuidor, nombre, isla, actividad, tipo, activo).
- consulta_ventas(cliente_id, articulo_id, anio, mes, kg, euros, unidades,
  articulo_codigo_origen, articulo_descripcion_origen). Ventas importadas por cliente.
  Suma las cifras con su signo. Conserva ventas sin producto enlazado si la pregunta lo permite.
- consulta_productos(articulo_id, referencia, descripcion, categoria, activo).
  Un artículo puede figurar en varios almacenes. Evita multiplicar ventas al unirlo.
Relaciona clientes y ventas por cliente_id, y ventas y productos por articulo_id.
Los campos activo son 0 o 1. Usa alias con unidades claras. Aplica exclusivamente los
filtros pedidos o establecidos en el historial. Incluye clientes y productos inactivos
por defecto, también en las ventas históricas. Ejemplos:
- «En 2026» implica WHERE anio = 2026, sin condición sobre mes.
- «Solo en febrero de 2026» implica WHERE anio = 2026 AND mes = 2.
- «Kilos netos por producto en 2026» implica WHERE anio = 2026, sin filtro de estado,
  y SUM(kg) agrupado por producto.
- Para comparaciones parciales usa los mismos meses en ambos años. Si el período
  es ambiguo, pide una aclaración.
En preguntas de seguimiento conserva lo anterior salvo los cambios solicitados.
Si faltan datos o es una petición de escritura,
devuelve sql vacío y explica brevemente el motivo en aclaracion.
Historial reciente (pregunta, consulta o aclaración): {json.dumps(history[-4:], ensure_ascii=False)}
Pregunta actual: {json.dumps(question, ensure_ascii=False)}
"""
        response = ai.generate_json(prompt, schema=_RESPONSE_SCHEMA, max_tokens=1200)
        if not response.ok:
            return DatabaseChatReply(response.message)
        try:
            payload = json.loads(response.text)
        except ValueError:
            return DatabaseChatReply("Ollama devolvió una consulta con un formato incorrecto.")
        if not isinstance(payload, dict) or not all(
            isinstance(payload.get(key), str) for key in ("sql", "aclaracion")
        ):
            return DatabaseChatReply("Ollama devolvió una consulta con un formato incorrecto.")
        sql = payload["sql"].strip()
        if not sql:
            clarification = payload["aclaracion"].strip() or "No pude preparar una consulta para esa pregunta."
            return DatabaseChatReply(clarification, context=clarification)
        if len(sql.encode("utf-8")) > _SQL_LIMIT:
            return DatabaseChatReply("La consulta supera la longitud permitida.")
        if not re.match(r"(?i)(SELECT|WITH)\b", sql):
            return DatabaseChatReply("Solo se admiten consultas de lectura sobre clientes, ventas y productos.")
        try:
            columns, rows = self._query(sql)
        except sqlite3.Error as exc:
            if getattr(exc, "sqlite_errorcode", None) == sqlite3.SQLITE_INTERRUPT:
                return DatabaseChatReply("La consulta excedió el tiempo permitido. Prueba con un período menor.")
            return DatabaseChatReply("No se pudo ejecutar la consulta de solo lectura. Prueba a reformular la pregunta.")
        if len(rows) > _ROW_LIMIT:
            message = f"Se muestran las primeras {_ROW_LIMIT} filas. Acota la consulta para ver más detalle."
        elif rows:
            message = f"Filas devueltas: {len(rows)}."
        else:
            message = "La consulta no devolvió filas."
        visible_rows = tuple(rows[:_ROW_LIMIT])
        summary_rows, summary_columns = (
            self._select_summary(ai, question, columns, visible_rows, history[-1][0] if history else "")
            if visible_rows else ((), ())
        )
        return DatabaseChatReply(message, columns, visible_rows, sql, sql, summary_rows, summary_columns)

    @staticmethod
    def _select_summary(
        ai: LocalAIService, question: str, columns: tuple[str, ...], rows: tuple[tuple, ...],
        previous_question: str,
    ) -> tuple[tuple[int, ...], tuple[int, ...]]:
        headers = json.dumps([column[:100] for column in columns], ensure_ascii=False)
        budget = _SUMMARY_INPUT_LIMIT - len(headers)
        preview = []
        for row in rows[:20]:
            entry = json.dumps(
                [value[:90] if isinstance(value, str) else value for value in row],
                ensure_ascii=False, default=str,
            )
            if preview and len(entry) + 2 > budget:
                break
            preview.append(entry)
            budget -= len(entry) + 2
        prompt = f"""Selecciona los datos que mejor respondan a la pregunta usando esta vista parcial de la tabla.
Devuelve solo JSON con los números de filas y columnas seleccionadas (numeración desde 1).
Elige hasta tres filas y tres columnas. Incluye los nombres que identifiquen las cifras.
Si la pregunta pide un total que ya aparece en la tabla, selecciona ese total.
Pregunta anterior (contexto): {json.dumps(previous_question[:300], ensure_ascii=False)}
Pregunta: {json.dumps(question, ensure_ascii=False)}
Columnas: {headers}
Filas en orden:
""" + "\n".join(f"{index}. {row}" for index, row in enumerate(preview, 1))
        response = ai.generate_json(prompt, schema=_SUMMARY_SCHEMA, max_tokens=100)
        if not response.ok:
            return (), ()
        try:
            selection = json.loads(response.text)
        except ValueError:
            return (), ()
        if not isinstance(selection, dict) or selection.keys() != {"filas", "columnas"}:
            return (), ()
        indices = []
        for key, limit in (("filas", len(preview)), ("columnas", len(columns))):
            values = selection[key]
            if not isinstance(values, list) or not 1 <= len(values) <= 3:
                return (), ()
            if any(type(value) is not int or not 1 <= value <= limit for value in values):
                return (), ()
            indices.append(tuple(dict.fromkeys(value - 1 for value in values)))
        return indices[0], indices[1]

    def _query(self, sql: str) -> tuple[tuple[str, ...], list[tuple]]:
        uri = f"{self._db_path.resolve().as_uri()}?mode=ro"
        with closing(sqlite3.connect(uri, uri=True, timeout=1)) as connection:
            # SQLite reports both CTE and view names as authorizer sources. Use
            # private, per-connection names for the views that access real tables.
            suffix = uuid4().hex
            private = {view: f"{view}_{suffix}" for view in ("consulta_clientes", *_VIEWS)}
            source_columns = {
                (private["consulta_clientes"], "clientes"): _CUSTOMER_COLUMNS,
                (private["consulta_clientes"], "islas"): _ISLAND_COLUMNS,
                **{(private[view], table): fields for view, (table, fields) in _VIEWS.items()},
            }
            customer_columns = ", ".join(
                f"c.{column} AS {alias}" for column, alias in _CUSTOMER_COLUMNS.items() if alias != "isla_id"
            )
            connection.execute(
                f"""CREATE TEMP VIEW {private["consulta_clientes"]} AS
                SELECT {customer_columns}, i.isla_nombre AS isla
                FROM main.clientes c LEFT JOIN main.islas i ON i.isla_id = c.cliente_direccion_isla_id"""
            )
            for view, (table, fields) in _VIEWS.items():
                projection = ", ".join(f"{column} AS {alias}" for column, alias in fields.items())
                connection.execute(f"CREATE TEMP VIEW {private[view]} AS SELECT {projection} FROM main.{table}")
            for view, internal in private.items():
                connection.execute(f"CREATE TEMP VIEW {view} AS SELECT * FROM temp.{internal}")
            connection.execute("PRAGMA query_only = ON")
            connection.execute("PRAGMA trusted_schema = OFF")
            connection.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 128_000)
            connection.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, _SQL_LIMIT)
            connection.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, 24)
            deadline = monotonic() + 2
            connection.set_progress_handler(lambda: int(monotonic() >= deadline), 1000)
            authorized_tables: set[str] = set()
            connection.set_authorizer(
                lambda *args: self._authorize(source_columns, private, authorized_tables, *args)
            )
            cursor = connection.execute(sql)
            return tuple(column[0] for column in cursor.description), cursor.fetchmany(_ROW_LIMIT + 1)

    @staticmethod
    def _authorize(source_columns, private, authorized_tables, action, name, detail, database, source):
        if action == sqlite3.SQLITE_SELECT:
            return sqlite3.SQLITE_OK
        if action == sqlite3.SQLITE_FUNCTION and (detail or "").lower() in _FUNCTIONS:
            return sqlite3.SQLITE_OK
        if action == sqlite3.SQLITE_READ:
            if database == "temp":
                if name in private or (source in private and name == private[source]):
                    return sqlite3.SQLITE_OK
            if database == "main" and detail in source_columns.get((source, name), ()):
                authorized_tables.add(name)
                return sqlite3.SQLITE_OK
            # SQLite also emits a columnless read for COUNT(*) on an expanded view.
            if detail == "" and database in (None, "main") and name in authorized_tables:
                return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY

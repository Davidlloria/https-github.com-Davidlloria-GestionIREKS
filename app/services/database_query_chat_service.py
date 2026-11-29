from __future__ import annotations

import json
import math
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
    "properties": {"frase": {"type": "string"}},
    "required": ["frase"],
    "additionalProperties": False,
}
_RANKING_SCHEMA = {
    "type": "object",
    "properties": {"enfoque": {"type": "string", "enum": ["clasificacion", "compras"]}},
    "required": ["enfoque"],
    "additionalProperties": False,
}
SUMMARY_CELL = re.compile(r"\[F([1-9][0-9]?)C([1-9][0-9]?)\]")
_NUMBER_WORD = re.compile(
    r"\b(?:cero|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|"
    r"catorce|quince|dieci\w*|veinte|veinti\w*|treinta|cuarenta|cincuenta|sesenta|setenta|"
    r"ochenta|noventa|cien|ciento|\w*cient[oa]s|mil|mill[oó]n(?:es)?|bill[oó]n(?:es)?)\b",
    re.IGNORECASE,
)
_ROW_LIMIT = 200
_SQL_LIMIT = 8000
_SUMMARY_INPUT_LIMIT = 4200
_PRODUCT_RANKING_YEAR = re.compile(
    r"(?:qu[eé] productos se vendieron m[aá]s(?: kilos)?|"
    r"(?:qu[eé] productos|cu[aá]les fueron los productos) (?:fueron los )?m[aá]s vendidos)"
    r" en (20[0-9]{2})"
)
_PRODUCT_RANKING_SQL = """
WITH catalogo_id AS (
    SELECT articulo_id, MIN(NULLIF(TRIM(referencia), '')) AS codigo,
           MIN(NULLIF(TRIM(descripcion), '')) AS nombre
    FROM consulta_productos
    WHERE NULLIF(TRIM(articulo_id), '') IS NOT NULL
    GROUP BY articulo_id
), catalogo_codigo AS (
    SELECT UPPER(TRIM(referencia)) AS codigo,
           MIN(articulo_id) AS articulo_id,
           MIN(NULLIF(TRIM(descripcion), '')) AS nombre
    FROM consulta_productos
    WHERE NULLIF(TRIM(referencia), '') IS NOT NULL
      AND NULLIF(TRIM(articulo_id), '') IS NOT NULL
    GROUP BY UPPER(TRIM(referencia))
    HAVING COUNT(DISTINCT articulo_id) = 1
)
SELECT COALESCE(MAX(i.codigo), MAX(c.codigo), MAX(NULLIF(UPPER(TRIM(v.articulo_codigo_origen)), '')),
                'Sin código') AS codigo_producto,
       COALESCE(MAX(i.nombre), MAX(c.nombre), MAX(NULLIF(TRIM(v.articulo_descripcion_origen), '')),
                'Sin descripción') AS nombre_producto,
       SUM(v.kg) AS kilos_totales
FROM consulta_ventas v
LEFT JOIN catalogo_id i ON i.articulo_id = v.articulo_id
LEFT JOIN catalogo_codigo c ON i.articulo_id IS NULL AND c.codigo = UPPER(TRIM(v.articulo_codigo_origen))
WHERE v.anio = {year}
GROUP BY COALESCE('id:' || i.articulo_id, 'id:' || c.articulo_id,
                  'id:' || NULLIF(TRIM(v.articulo_id), ''),
                  'codigo:' || NULLIF(UPPER(TRIM(v.articulo_codigo_origen)), ''),
                  'descripcion:' || NULLIF(UPPER(TRIM(v.articulo_descripcion_origen)), ''))
ORDER BY kilos_totales DESC, codigo_producto
""".strip()


@dataclass(frozen=True)
class DatabaseChatReply:
    message: str
    columns: tuple[str, ...] = ()
    rows: tuple[tuple, ...] = ()
    sql: str = ""
    context: str = ""
    summary_template: str = ""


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
Si se piden productos vendidos, devuelve el código y una columna nombre_producto:
usa la descripción del catálogo o, si falta, articulo_descripcion_origen.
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
        ranking = _PRODUCT_RANKING_YEAR.fullmatch(question.lower().strip(" ¿?!."))
        sql = _PRODUCT_RANKING_SQL.format(year=int(ranking[1])) if ranking else payload["sql"].strip()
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
        template = (
            self._draft_summary(ai, question, columns, visible_rows, history[-1][0] if history else "")
            if visible_rows else ""
        )
        return DatabaseChatReply(message, columns, visible_rows, sql, sql, template)

    @staticmethod
    def _draft_summary(
        ai: LocalAIService, question: str, columns: tuple[str, ...], rows: tuple[tuple, ...],
        previous_question: str,
    ) -> str:
        ranking = DatabaseQueryChatService._kg_ranking(ai, question, columns, rows)
        if ranking:
            return ranking
        headers = json.dumps([column[:100] for column in columns], ensure_ascii=False)
        budget = _SUMMARY_INPUT_LIMIT - len(headers)
        preview = []
        for row_number, row in enumerate(rows[:20], 1):
            entry = json.dumps(
                {
                    f"F{row_number}C{column_number}": value[:90] if isinstance(value, str) else value
                    for column_number, value in enumerate(row, 1)
                },
                ensure_ascii=False, default=str,
            )
            if preview and len(entry) + 2 > budget:
                break
            preview.append(entry)
            budget -= len(entry) + 2
        prompt = f"""Responde directamente a la pregunta en una oración breve en español, con verbo.
Devuelve solo JSON con la clave frase. Cada celda de la tabla trae su identificador junto a su valor.
Para citar el valor de una celda, copia su identificador entre corchetes, como [F1C2].
Ejemplo: con {{"F1C1":"Tienda de ejemplo","F1C2":74}} para cliente y kilos, responde
{{"frase":"[F1C1] registró un volumen neto de [F1C2]."}}
El sujeto debe citar la celda que contiene el nombre del cliente o producto, si corresponde.
Una referencia aislada no es una respuesta: escribe la oración completa.
Usa solo datos de la tabla mediante referencias. No escribas cifras ni números en palabras,
no copies los valores de las celdas ni añadas unidades después de las referencias.
No inventes totales, rankings o comparaciones que la tabla no demuestre.
Si la vista parcial no permite responder, devuelve frase vacía.
Pregunta anterior (contexto): {json.dumps(previous_question[:300], ensure_ascii=False)}
Pregunta: {json.dumps(question, ensure_ascii=False)}
Columnas: {headers}
Filas en orden (identificador y valor):
""" + "\n".join(preview)
        response = ai.generate_json(prompt, schema=_SUMMARY_SCHEMA, max_tokens=120)
        if not response.ok:
            return ""
        try:
            payload = json.loads(response.text)
        except ValueError:
            return ""
        if not isinstance(payload, dict) or payload.keys() != {"frase"} or not isinstance(payload["frase"], str):
            return ""
        template = payload["frase"].strip()
        references = SUMMARY_CELL.findall(template)
        prose = SUMMARY_CELL.sub("", template)
        if (
            not 1 <= len(references) <= 9 or len(template) > 360 or "\n" in template
            or not any(char.isalpha() for char in prose)
            or any(char.isnumeric() or char in "[]{}€%" for char in prose)
            or _NUMBER_WORD.search(prose)
        ):
            return ""
        for row, column in references:
            row_index, column_index = int(row) - 1, int(column) - 1
            if row_index >= len(preview) or column_index >= len(columns):
                return ""
            if rows[row_index][column_index] in (None, ""):
                return ""
        return template

    @staticmethod
    def _kg_ranking(
        ai: LocalAIService, question: str, columns: tuple[str, ...], rows: tuple[tuple, ...],
    ) -> str:
        if not re.search(r"\b(?:m[aá]s|mayor(?:es)?|top|ranking)\b", question, re.IGNORECASE):
            return ""
        if re.search(r"\bm[aá]s\s+de\b", question, re.IGNORECASE):
            return ""
        product_ranking = "nombre_producto" in columns and re.search(r"\bproductos?\b", question, re.IGNORECASE)
        customer_ranking = re.search(r"\bclientes?\b", question, re.IGNORECASE)
        if not product_ranking and not customer_ranking:
            return ""
        headers = [set(re.findall(r"[^\W\d_]+", column.lower())) for column in columns]
        names = [columns.index("nombre_producto")] if product_ranking else [
            i for i, words in enumerate(headers)
            if ("cliente" in words or words in ({"nombre"}, {"nombre", "comercial"}))
            and not words & {"id", "codigo", "código", "cod"}
        ]
        kilos = [i for i, words in enumerate(headers)
                 if words & {"kg", "kilo", "kilos", "kilogramo", "kilogramos"}
                 and not words & {"precio", "promedio", "media", "pct", "variación", "variacion"}
                 and "%" not in columns[i] and "€" not in columns[i]]
        if len(names) != 1 or len(kilos) != 1:
            return ""
        name, weight = names[0], kilos[0]
        totals = [row[weight] for row in rows]
        if any(type(total) not in (int, float) or not math.isfinite(total) for total in totals):
            return ""
        if any(left < right for left, right in zip(totals, totals[1:])):
            return ""
        leaders = rows[:3]
        if any(not isinstance(row[name], str) or not row[name].strip() for row in leaders):
            return ""
        response = ai.generate_json(
            "Elige cómo iniciar una frase sobre los primeros resultados de la tabla. "
            "Usa «clasificacion» para destacar el orden o «compras» para destacar el volumen. "
            f"Pregunta: {json.dumps(question, ensure_ascii=False)}\n"
            f"Primeras filas ({'producto' if product_ranking else 'cliente'}, kilos): "
            f"{json.dumps([(row[name][:90], row[weight]) for row in leaders], ensure_ascii=False)}",
            schema=_RANKING_SCHEMA,
            max_tokens=35,
        )
        style = None
        if response.ok:
            try:
                choice = json.loads(response.text)
            except ValueError:
                choice = None
            if isinstance(choice, dict):
                style = choice.get("enfoque")
        entries = [f"[F{i}C{name + 1}] con [F{i}C{weight + 1}]" for i in range(1, len(leaders) + 1)]
        if len(entries) == 1:
            return f"[F1C{name + 1}] encabeza la tabla con [F1C{weight + 1}]."
        listing = ", ".join(entries[:-1]) + " y " + entries[-1]
        if style == "compras":
            subject = "Los productos más vendidos por kilos" if product_ranking else "Los clientes con más kilos"
            return f"{subject} en la tabla fueron {listing}."
        return f"Encabezan la tabla {listing}."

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

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from hashlib import sha256
from io import BytesIO
from math import isclose, isfinite
from pathlib import Path
import re
from uuid import uuid4

import fitz
from openpyxl import load_workbook
from sqlmodel import Session, select

from app.core.database import engine
from app.models import Cliente, Distribuidor, IngredienteIreks, Pedido, ReferenciaDistribuidor
from app.services.order_service import OrderLineInput, OrderService


@dataclass(frozen=True)
class CadelsaLine:
    code: str
    description: str
    units: float
    weight_kg: float | None
    issue: str = ""


@dataclass(frozen=True)
class CadelsaResolvedLine:
    source: CadelsaLine
    article_id: str
    reference: str
    name: str
    issue: str = ""


@dataclass(frozen=True)
class CadelsaPreview:
    client_id: str
    source_ref: str
    lines: tuple[CadelsaResolvedLine, ...]


class CadelsaOrderImportService:
    """Importación de pedidos CADELSA en PDF con texto o Excel, con vista previa."""

    @staticmethod
    def is_cadelsa_client(client: Cliente | None) -> bool:
        return bool(
            client
            and client.activo
            and client.cliente_nombre_comercial.strip().upper() == "CADELSA LZA"
            and client.cliente_tipo.strip().lower() in {"directo", "cliente directo", "cliente_directo"}
        )

    @staticmethod
    def _code(value: str) -> str:
        clean = value.strip().upper()
        return (clean.lstrip("0") or "0") if clean.isdigit() else clean

    @staticmethod
    def parse_text(text: str) -> tuple[CadelsaLine, ...]:
        upper = text.upper()
        if not all(marker in upper for marker in ("CADELSA", "LANZAROTE", "CANTIDAD FMT", "CANTIDAD U.B.")):
            raise ValueError("El PDF no tiene el formato de pedido CADELSA Lanzarote.")
        body = upper.split("CANTIDAD U.B.", 1)[1].split("PIE PEDIDO", 1)[0]
        # Una referencia abre cada registro; el texto PDF puede separar las columnas en líneas.
        starts = list(re.finditer(r"(?m)^\s*(\d{8})\b", body))
        if not starts:
            raise ValueError("No se encontraron artículos en el PDF. Se requiere un PDF con texto.")
        prefix = body[:starts[0].start()]
        if prefix.strip("- \r\n\t"):
            raise ValueError("Hay contenido no reconocido antes de los artículos.")
        lines: list[CadelsaLine] = []
        number = r"\d+(?:\.\d{3})*(?:,\d+)?"
        pattern = re.compile(rf"(\d{{8}})\s+(.+?)\s+({number})\s+UNI\s+({number})")
        for index, start in enumerate(starts):
            end = starts[index + 1].start() if index + 1 < len(starts) else len(body)
            block = " ".join(body[start.start():end].split())
            match = pattern.fullmatch(block)
            if match is None or len(re.findall(r"\bUNI\b", block)) != 1:
                raise ValueError(f"Línea no reconocida: {start.group(1)}. No se ha importado nada.")
            code, description, qty, base_qty = match.groups()
            units = float(qty.replace(".", "").replace(",", "."))
            base_units = float(base_qty.replace(".", "").replace(",", "."))
            weight = re.search(r"(\d+(?:[,.]\d+)?)\s*(KG|K|G)\s*$", description)
            if units <= 0 or units != base_units or weight is None:
                raise ValueError(f"Cantidad o formato no válido en {code}.")
            kg = float(weight.group(1).replace(",", ".")) / (1000 if weight.group(2) == "G" else 1)
            if kg <= 0:
                raise ValueError(f"Peso no válido en {code}.")
            lines.append(CadelsaLine(code, description, units, kg))
        return tuple(lines)

    @staticmethod
    def parse_excel(data: bytes) -> tuple[CadelsaLine, ...]:
        required = ("artículo", "descripción", "envase", "cantidad", "cantidad u.b.", "fmt")
        workbook = load_workbook(BytesIO(data), read_only=True, data_only=True)
        try:
            if len(workbook.worksheets) != 1:
                raise ValueError("El Excel debe tener una sola hoja de pedido.")
            rows = workbook.worksheets[0].values
            headers = [str(value or "").strip().casefold() for value in next(rows, ())]
            if any(headers.count(name) != 1 for name in required):
                raise ValueError("El Excel debe contener Artículo, Descripción, Envase, Cantidad, Cantidad U.B. y FMT.")
            columns = [headers.index(name) for name in required]
            lines = []
            for row_number, row in enumerate(rows, 2):
                if all(value is None or value == "" for value in row):
                    continue
                raw_code, description, package, quantity, base_quantity, unit = (row[index] for index in columns)
                code = str(raw_code or "").strip()
                if isinstance(raw_code, float) and raw_code.is_integer():
                    code = str(int(raw_code))
                if not re.fullmatch(r"[0-9]{1,8}", code) or int(code) == 0 or not str(description or "").strip():
                    raise ValueError(f"Fila {row_number}: artículo o descripción no válidos.")
                try:
                    units, base_units = (float(str(value).strip().replace(",", ".")) for value in (quantity, base_quantity))
                except ValueError:
                    raise ValueError(f"Fila {row_number}: cantidades no válidas.") from None
                if not isfinite(units) or units <= 0 or units != base_units or str(unit).strip().upper() != "UNI":
                    raise ValueError(f"Fila {row_number}: Cantidad y Cantidad U.B. deben coincidir, ser positivas y usar UNI.")
                weight = re.fullmatch(r"(\d+(?:[,.]\d+)?)\s*(KG|K|G)", str(package or "").strip().upper())
                kg = None
                if weight:
                    kg = float(weight[1].replace(",", ".")) / (1000 if weight[2] == "G" else 1)
                issue = ""
                if kg is None or not isfinite(kg) or kg <= 0:
                    kg = None
                    issue = f"Fila {row_number}: envase «{package or ''}» sin peso verificable en kg o g"
                lines.append(CadelsaLine(code, str(description).strip(), units, kg, issue))
            if not lines:
                raise ValueError("El Excel no contiene líneas de pedido.")
            return tuple(lines)
        finally:
            workbook.close()

    def _resolve(self, session: Session, lines: tuple[CadelsaLine, ...]) -> tuple[CadelsaResolvedLine, ...]:
        distributors = list(session.exec(select(Distribuidor)))
        igsa_ids = {d.distribuidor_id for d in distributors if d.distribuidor_nombre_comercial.strip().upper() == "IGSA"}
        if len(igsa_ids) != 1:
            raise ValueError("Debe existir un único distribuidor IGSA para resolver las referencias.")
        refs = list(session.exec(select(ReferenciaDistribuidor).where(ReferenciaDistribuidor.distribuidor_id.in_(igsa_ids))))
        products = list(session.exec(select(IngredienteIreks)))
        resolved: list[CadelsaResolvedLine] = []
        for line in lines:
            ids = {r.articulo_id for r in refs if self._code(r.articulo_referencia_distribuidor) == self._code(line.code)}
            matches = [p for p in products if p.articulo_id in ids]
            if self._code(line.code) == "72" and len(matches) > 1 and len(matches) == len(ids):
                # CADELSA usa la ficha vigente para pedidos actuales; la ficha
                # anterior se conserva para las ventas históricas de IGSA.
                references = {str(p.articulo_referencia_corta or "").strip().upper() for p in matches}
                current = [p for p in matches if str(p.articulo_referencia_corta or "").strip().upper() == "27553"]
                if references == {"275021", "27553"} and len(current) == 1 and len(matches) == 2:
                    matches = current
                    ids = {current[0].articulo_id}
            if self._code(line.code) == "5927" and len(matches) > 1:
                # La ficha elegida para esta equivalencia tiene la misma referencia
                # IREKS que la ficha antigua, pero una identidad distinta.
                correct = [p for p in matches if p.articulo_referencia.strip().upper() == "D1265049"
                           and p.articulo_descripcion.strip().upper() == "PASTA CREAM LIQUER"]
                if len(correct) == 1 and len(matches) == len(ids):
                    matches = correct
                    ids = {correct[0].articulo_id}
            if len(ids) != 1 or len(matches) != 1:
                issue = "Equivalencia IGSA inexistente o ambigua"
                if line.issue:
                    issue = f"{line.issue}. {issue}"
                resolved.append(CadelsaResolvedLine(line, "", "", "", issue))
                continue
            product = matches[0]
            issue = line.issue
            if not issue and not product.articulo_status_activo:
                issue = "Producto inactivo"
            elif not issue and line.weight_kg is not None and not isclose(
                float(product.articulo_envase_peso_total or 0), line.weight_kg, abs_tol=0.0001,
            ):
                issue = f"Envase distinto: ficha {product.articulo_envase_peso_total:g} kg / archivo {line.weight_kg:g} kg"
            resolved.append(CadelsaResolvedLine(line, product.articulo_id, product.articulo_referencia, product.articulo_descripcion, issue))
        return tuple(resolved)

    def preview(self, path: Path, client_id: str) -> CadelsaPreview:
        suffix = path.suffix.lower()
        if suffix not in {".pdf", ".xlsx"}:
            raise ValueError("Selecciona un archivo PDF o Excel (.xlsx).")
        data = path.read_bytes()
        if suffix == ".xlsx":
            lines = self.parse_excel(data)
            source_ref = "CADELSA-XLSX:" + sha256(data).hexdigest()
        else:
            with fitz.open(stream=data, filetype="pdf") as document:
                pages = [page.get_text() for page in document]
            if not pages or any(not page.strip() for page in pages):
                raise ValueError("El PDF contiene páginas sin texto seleccionable. Usa el Excel del pedido.")
            # Procesar cada página evita mezclar cabeceras repetidas con las líneas.
            lines = tuple(line for page in pages for line in self.parse_text(page))
            source_ref = "CADELSA-PDF:" + sha256(data).hexdigest()
        with Session(engine) as session:
            if not self.is_cadelsa_client(session.get(Cliente, client_id)):
                raise ValueError("Selecciona el cliente directo CADELSA LZA.")
            if session.exec(select(Pedido).where(Pedido.almacen_id == client_id, Pedido.pedido_ref == source_ref)).first():
                raise ValueError("Este archivo ya se ha importado para CADELSA LZA.")
            return CadelsaPreview(client_id, source_ref, self._resolve(session, lines))

    def save(self, preview: CadelsaPreview, order_date: date) -> str:
        with Session(engine) as session:
            if not self.is_cadelsa_client(session.get(Cliente, preview.client_id)):
                raise ValueError("Selecciona el cliente directo CADELSA LZA.")
            current = self._resolve(session, tuple(row.source for row in preview.lines))
            if not current or any(row.issue for row in current) or current != preview.lines:
                raise ValueError("Hay incidencias o cambios en los productos. Vuelve a abrir la vista previa.")
        totals: dict[str, float] = {}
        for row in current:
            totals[row.article_id] = totals.get(row.article_id, 0) + row.source.units
        return OrderService().create_order(
            almacen_id=preview.client_id,
            pedido_fecha=order_date,
            pedido_numero="CAD-" + uuid4().hex.upper(),
            lines=[OrderLineInput(article_id, units) for article_id, units in totals.items()],
            pedido_ref=preview.source_ref,
        )

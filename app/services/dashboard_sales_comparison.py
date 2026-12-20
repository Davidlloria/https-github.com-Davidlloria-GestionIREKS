"""Comparable monthly kg by sales source, using the same units as Home."""
from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from typing import Literal

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.core.database import engine
from app.models import Cliente, Isla, VentaMensualRaw as Sale

Source = Literal["ireks", "igsa"]


@dataclass
class Breakdown:
    name: str
    kg: float
    previous: float | None


@dataclass
class SalesComparison:
    year: int
    current: list[float | None]
    previous: list[float | None]
    articles: list[Breakdown]
    islands: list[Breakdown]
    products: list[Breakdown]


def sales_comparison(source: Source, month: int, today: date) -> SalesComparison:
    sources = ["ireks"] if source == "ireks" else ["igsa", "igsa_pdf", "igsa_book"]
    source_filter = func.lower(Sale.fuente).in_(sources)
    with Session(engine) as session:
        periods = session.exec(select(Sale.periodo).where(
            source_filter, col(Sale.periodo) <= today.strftime("%Y-%m"),
            (col(Sale.venta_kilos) != 0) | (col(Sale.venta_kilos_sc) != 0),
        ).distinct().order_by(col(Sale.periodo).desc()))
        last = next((p for p in periods if len(p) == 7 and p[:4].isdigit()
                     and p[4] == "-" and p[5:].isdigit() and 1 <= int(p[5:]) <= 12), None)
        if not last:
            return SalesComparison(today.year, [], [], [], [], [])
        year, end = map(int, last.split("-"))
        keys = {f"{year - offset}-{m:02d}": (offset, m - 1)
                for offset in range(2) for m in range(1, end + 1)}
        rows = session.exec(select(
            Sale.periodo, Sale.articulo_id, Sale.articulo_codigo_origen,
            Sale.articulo_descripcion_origen, Isla.isla_nombre, Sale.venta_kilos, Sale.venta_kilos_sc,
        ).select_from(Sale).outerjoin(Cliente, Cliente.cliente_id == Sale.cliente_id)
          .outerjoin(Isla, Isla.isla_id == Cliente.cliente_direccion_isla_id)
          .where(source_filter, col(Sale.periodo).in_(list(keys)))
          .order_by(col(Sale.periodo).desc()))
        series = [[None] * end for _ in range(2)]
        articles = defaultdict(lambda: [0.0, 0.0])
        islands = defaultdict(lambda: [0.0, 0.0])
        labels = {}
        for period, article, code, description, island, kg, sc in rows:
            offset, index = keys[period]
            weight = (kg or 0) + (sc or 0)
            series[offset][index] = (series[offset][index] or 0) + weight
            if month and index + 1 != month:
                continue
            name = (description or "").strip() or code or "Sin descripción"
            key = article or code or name
            labels.setdefault(key, name)
            articles[key][offset] += weight
            islands[(island or "").strip() or "Sin isla asignada"][offset] += weight

    indices = [month - 1] if month else range(end)
    comparable = all(i < end and series[0][i] is not None and series[1][i] is not None for i in indices)

    def ranked(groups, names):
        result = [Breakdown(names.get(key, key), current, prior if comparable else None)
                  for key, (current, prior) in groups.items() if current or (comparable and prior)]
        return sorted(result, key=lambda row: (-row.kg, row.name.casefold()))

    products = ranked(articles, labels)
    return SalesComparison(year, *series, products[:8], ranked(islands, {}), products)

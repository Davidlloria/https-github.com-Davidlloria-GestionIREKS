"""Rolling order detail for the central purchasing dashboard."""
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Literal

from sqlmodel import Session, select

from app.core.database import engine
from app.models import Albaran, AlbaranItem, IngredienteIreks, Pedido
from app.services.order_query_service import OrderQueryService

Period = Literal["30d", "12m"]


@dataclass
class Article:
    code: str
    name: str
    ordered: float
    documented: float = 0
    received: float = 0
    pending: float = 0


@dataclass
class Shipment:
    key: str
    number: str
    day: date
    lines: list[Article] = field(default_factory=list)


@dataclass
class CentralOrders:
    start: date
    end: date
    orders: list[Shipment]
    missing_weights: int


def central_orders(period: Period, today: date) -> CentralOrders:
    if period == "30d":
        start = today - timedelta(days=29)
    else:
        # The first included day follows last year's anniversary.
        anniversary = today.replace(day=28) if (today.month, today.day) == (2, 29) else today
        start = anniversary.replace(year=today.year - 1) + timedelta(days=1)

    query = OrderQueryService()
    with Session(engine) as session:
        delivered = select(Albaran.pedido_id)
        rows = session.exec(select(Pedido).where(
            Pedido.pedido_fecha.between(start, today),
            Pedido.pedido_estado.in_(["E", "M"]) | Pedido.pedido_id.in_(delivered),
        ).order_by(Pedido.pedido_fecha.desc(), Pedido.pedido_numero.desc())).all()
        orders = {p.pedido_id: Shipment(p.pedido_id, p.pedido_numero, p.pedido_fecha) for p in rows}
        if not orders:
            return CentralOrders(start, today, [], 0)

        # Allocate across the entire warehouse history before filtering by date.
        allocations = {}
        stats = {}
        for order in {p.almacen_id: p for p in rows}.values():
            _, quantities, _ = query._build_operational_assignment(
                session, order.pedido_id, receipt_allocations=allocations,
            )
            stats.update(quantities)

        catalog = {a.articulo_id: a for a in session.exec(select(IngredienteIreks))}
        missing = set()
        weights = {}
        lines = {}
        for (pid, code), qty in stats.items():
            if pid not in orders:
                continue
            item = catalog.get(code)
            weight = float(item.articulo_envase_peso_total or 0) if item else 0
            if weight <= 0:
                missing.add(code)
                weight = 0
            weights[code] = weight
            line = Article(code, (item.articulo_descripcion if item else None) or code,
                           round(qty["ordered"] * weight, 4))
            lines[pid, code] = line
            orders[pid].lines.append(line)

        for row in session.exec(select(AlbaranItem).where(AlbaranItem.item_id.in_(list(allocations)))):
            for pid, units in allocations[row.item_id].items():
                line = lines.get((pid, row.articulo_id))
                if line is None:
                    continue
                kg = units * weights[row.articulo_id]
                line.documented += kg
                if row.recepcion_fisica_pendiente:
                    line.pending += kg
                else:
                    line.received += kg
            # A confirmed shortage reduces operational units, not the original delivery note.
            shortage = row.articulo_cantidad - row.cantidad_operativa
            source = lines.get((row.pedido_id, row.articulo_id))
            if shortage > 0 and source:
                source.documented += shortage * weights[row.articulo_id]

        for order in orders.values():
            order.lines.sort(key=lambda line: line.name.casefold())
        return CentralOrders(start, today, list(orders.values()), len(missing))

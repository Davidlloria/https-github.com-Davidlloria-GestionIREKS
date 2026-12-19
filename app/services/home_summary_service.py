"""Read-only indicators for Inicio. Missing monthly imports stay absent."""
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.core.database import engine
from app.models import (
    AlmacenMovimiento as Move, AlmacenStock as Stock, Cliente, ClienteAgenda,
    Curso, Isla, VentaClientesRaw as Purchase, VentaMensualRaw as Sale,
)


@dataclass
class Month:
    source: str
    period: str
    kg: float
    euros: float


@dataclass
class Island:
    name: str
    total: int = 0
    new: int = 0


@dataclass
class Appointment:
    day: date
    customer: str
    kind: str
    status: str


@dataclass
class HomeSummary:
    today: date
    courses: int
    next_course: date | None
    expired: int
    expiring: int
    sales: list[Month]
    islands: list[Island]
    purchase_month: str | None
    today_count: int
    activities: list[Appointment]


def _sales(session, today):
    source = func.lower(Sale.fuente)
    rows = session.exec(select(
        source, Sale.periodo, func.sum(Sale.venta_kilos), func.sum(Sale.venta_kilos_sc),
        func.sum(Sale.venta_euros),
    ).where(
        source.in_(["ireks", "igsa", "igsa_pdf", "igsa_book"]),
        col(Sale.periodo).between(f"{today.year - 1}-01", today.strftime("%Y-%m")),
    ).group_by(source, Sale.periodo).order_by(Sale.periodo))
    months = {}
    for name, period, kg, sc, euros in rows:
        name = "IGSA" if name.startswith("igsa") else "IREKS"
        point = months.setdefault((name, period), Month(name, period, 0, 0))
        point.kg += (kg or 0) + (sc or 0)
        point.euros += euros or 0
    return list(months.values())


def _islands(session, today):
    period = col(Purchase.anio) * 100 + col(Purchase.mes)
    valid = [col(Purchase.anio) >= 1900, col(Purchase.mes).between(1, 12),
             period <= today.year * 100 + today.month, (col(Purchase.kg) > 0) | (col(Purchase.euros) > 0)]
    latest = session.exec(select(func.max(period)).where(*valid)).one()
    first = dict(session.exec(select(Purchase.cliente_id, func.min(period)).where(*valid)
                              .group_by(Purchase.cliente_id)).all())
    islands = {key: Island(name) for key, name in session.exec(select(Isla.isla_id, Isla.isla_nombre))}
    other = Island("Sin isla")
    for key, island, kind in session.exec(select(Cliente.cliente_id, Cliente.cliente_direccion_isla_id,
                                                 Cliente.cliente_tipo)):
        if (kind or "").strip().lower() == "distribuidor":
            continue
        row = islands.get(island, other)
        row.total += 1
        if latest and first.get(key) == latest:
            row.new += 1
    result = sorted(islands.values(), key=lambda row: -row.total)
    if other.total:
        result.append(other)
    return result, f"{latest // 100}-{latest % 100:02}" if latest else None


def _expiry(session, today, until):
    # Net movements per lot, only where the warehouse still has stock.
    rows = session.exec(select(Move.articulo_id, Move.articulo_caducidad).join(
        Stock, (col(Stock.articulo_id) == col(Move.articulo_id)) &
        (col(Stock.almacen_id) == col(Move.almacen_id))
    ).where(col(Stock.cantidad_total) > 0, col(Move.articulo_caducidad) <= until,
            col(Move.fecha_pedido) <= today).group_by(
        Move.almacen_id, Move.articulo_id, Move.articulo_lote, Move.articulo_caducidad
    ).having(func.sum(Move.cantidad) > 0))
    expired, soon = set(), set()
    for product, expiry in rows:
        (expired if expiry < today else soon).add(product)
    return len(expired), len(soon - expired)


def home_summary(db_engine=engine, today=None):
    today = today or date.today()
    until = today + timedelta(days=30)
    with Session(db_engine) as session:
        courses = session.exec(select(Curso.curso_fecha).where(
            col(Curso.curso_fecha).between(today, until)).order_by(Curso.curso_fecha)).all()
        islands, latest = _islands(session, today)
        expired, soon = _expiry(session, today, until)
        agenda = ClienteAgenda
        rows = session.exec(select(agenda.fecha_actividad, Cliente.cliente_nombre_comercial,
                                   agenda.tipo, agenda.estado).outerjoin(
            Cliente, col(Cliente.cliente_id) == col(agenda.cliente_id)
        ).where((col(agenda.fecha_actividad) == today) | (func.lower(agenda.estado) == "pendiente")))
        activities = [Appointment(day, name or "Sin cliente", kind, state) for day, name, kind, state in rows]
        activities.sort(key=lambda a: (a.day != today, a.day < today, abs((a.day - today).days)))
        return HomeSummary(today, len(courses), courses[0] if courses else None, expired, soon,
                           _sales(session, today), islands, latest, sum(a.day == today for a in activities),
                           activities[:4])

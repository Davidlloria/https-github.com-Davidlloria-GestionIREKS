"""Read-only summaries shared with the desktop dashboard."""
from datetime import date, datetime

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict

from app.services.central_orders import CentralOrders, Period, central_orders
from app.services.customer_dashboard_service import (
    CustomerDashboardService, DashboardIslandRow, DashboardReactivationRow,
)
from app.services.dashboard_sales_comparison import SalesComparison, Source, sales_comparison
from app.services.home_summary_service import HomeSummary, home_summary
from app.services.objectives_service import ObjectivesService
from app.services.order_dashboard_service import OrderDashboardService, OrderDashboardSnapshot
from app.services.sales_dashboard_service import SalesDashboardService, SalesDashboardSnapshot
from app.services.warehouse_dashboard_service import WarehouseDashboardService, WarehouseDashboardSnapshot, WarehouseLots

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


class Activity(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    agenda_id: str
    cliente_codigo: int
    responsable: str
    fecha_seguimiento: date | None
    fecha_actividad: date
    cliente_nombre: str
    isla_nombre: str
    tipo: str
    estado: str
    resumen: str
    prioridad: str


class Agenda(BaseModel):
    pending_today: int
    overdue: int
    completed_today: int
    customers_without_follow_up: int
    activities: list[Activity]
    reactivation_rows: list[DashboardReactivationRow]
    island_rows: list[DashboardIslandRow]
    reactivation_metric_label: str
    generated_at: datetime


@router.get("/agenda")
def agenda() -> Agenda:
    service = CustomerDashboardService()
    summary = service.load_snapshot()
    return Agenda(
        pending_today=summary.pending_today,
        overdue=summary.overdue,
        completed_today=summary.completed_today,
        customers_without_follow_up=summary.customers_without_follow_up,
        activities=[Activity.model_validate(row).model_copy(update={"resumen": row.resumen or row.detalle[:255]})
                    for row in service.list_all_activities()],
        reactivation_rows=summary.reactivation_rows,
        island_rows=summary.island_rows,
        reactivation_metric_label=summary.reactivation_metric_label,
        generated_at=summary.generated_at,
    )


@router.get("/orders")
def orders(period: Period | None = None) -> OrderDashboardSnapshot | CentralOrders:
    if period:
        return central_orders(period, date.today())
    return OrderDashboardService().load_snapshot()


@router.get("/warehouse")
def warehouse(lots: bool = False) -> WarehouseDashboardSnapshot | WarehouseLots:
    if lots:
        return WarehouseDashboardService().load_lots()
    return WarehouseDashboardService().load_snapshot()


@router.get("/sales")
def sales(source: Source | None = None, month: int = Query(0, ge=0, le=12)) -> SalesDashboardSnapshot | SalesComparison:
    if source:
        return sales_comparison(source, month, date.today())
    return SalesDashboardService().load_snapshot()


class Goal(BaseModel):
    name: str
    unit: str
    previous: float | None
    current: float | None
    annual_target: float | None
    points: float | None
    maximum: float
    status: str


class Objectives(BaseModel):
    years: list[int]
    year: int
    month: int
    provisional: bool
    base_max: float | None
    base: float | None
    extra: float | None
    total: float | None
    rows: list[Goal]


@router.get("/objectives")
def objectives(year: int | None = None, month: int | None = Query(None, ge=1, le=12)) -> Objectives:
    service = ObjectivesService()
    years = service.years()
    if year is not None and year not in years:
        raise HTTPException(404, "Campaña no disponible")
    year = year or years[0]
    campaign = service.campaign(year)
    month = month or service.latest_month(campaign)
    if not month:
        return Objectives(years=years, year=year, month=0, provisional=True,
                          base_max=None, base=None, extra=None, total=None, rows=[])
    result = service.calculate(campaign, month)
    return Objectives(
        years=years, year=year, month=month, provisional=result["provisional"],
        base_max=result["base_max"], base=result["base"], extra=result["extra"], total=result["total"],
        rows=[Goal(name=r.objective.name, unit=r.objective.unit, previous=r.previous,
                   current=r.current, annual_target=r.annual_target, points=r.points,
                   maximum=r.objective.maximum, status=r.status) for r in result["results"]],
    )


@router.get("/summary")
def summary() -> HomeSummary:
    return home_summary()

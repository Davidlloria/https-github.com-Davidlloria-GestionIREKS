"""Customer supply forecasts and their saved snapshots."""
import json
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP

from sqlmodel import Session, select

from app.core.database import engine
from app.models import AlmacenCatalogo, AlmacenMovimiento, Cliente, Distribuidor, IngredienteIreks, ReferenciaDistribuidor, TarifaPrecioIreks
from app.models.entities import ClientePrevision
from app.services.warehouse_inventory_service import compute_current_stock_rows


@dataclass(frozen=True)
class ForecastProduct:
    label: str
    price: Decimal | None
    article_id: str = ""
    name: str = ""
    distributor_code: str = ""
    price_kg: Decimal | None = None


@dataclass(frozen=True)
class ForecastLot:
    warehouse_id: str
    warehouse_name: str
    lot: str
    expiry: date | None
    available: Decimal
    consulted: datetime = field(default_factory=datetime.now)


class CustomerForecastService:
    def __init__(self, db_engine=None):
        self.engine = db_engine if db_engine is not None else engine

    def save(self, customer_id, kind, tariff, total, snapshot):
        if kind not in ("Previsión", "Presupuesto", "Pedido") or not snapshot["rows"]:
            raise ValueError("Selecciona un tipo válido y añade algún artículo.")
        with Session(self.engine) as session:
            if not customer_id or session.get(Cliente, customer_id) is None:
                raise ValueError("No se encuentra el cliente.")
            session.add(ClientePrevision(
                cliente_id=customer_id, tipo=kind, tarifa=tariff, total=total,
                lineas=len(snapshot["rows"]), contenido=json.dumps(snapshot, ensure_ascii=False),
            ))
            session.commit()

    def delete_version(self, customer_id: str, record_id: int) -> None:
        with Session(self.engine) as session:
            record = session.get(ClientePrevision, record_id)
            if record is None or record.cliente_id != customer_id:
                raise ValueError("No se encuentra esta versión para el cliente seleccionado.")
            session.delete(record)
            session.commit()

    def history(self, customer_id: str) -> list[ClientePrevision]:
        with Session(self.engine) as session:
            return list(session.exec(select(ClientePrevision).where(
                ClientePrevision.cliente_id == customer_id,
            ).order_by(ClientePrevision.fecha.desc(), ClientePrevision.id.desc())))

    def distributor_name(self, distributor_id: str) -> str:
        with Session(self.engine) as session:
            distributor = session.get(Distribuidor, distributor_id)
            if distributor is None:
                return ""
            return distributor.distribuidor_nombre_comercial or distributor.distribuidor_razon_social

    def catalog(self, customer_id: str, year: int, *, tariff: str | None = None) -> tuple[str, list[ForecastProduct]]:
        with Session(self.engine) as session:
            customer = session.get(Cliente, customer_id)
            if customer is None:
                raise ValueError("No se encuentra el cliente.")
            direct = (customer.cliente_tipo or "").strip().casefold() == "directo"
            if tariff is not None:
                if tariff not in ("IREKS", "Distribuidor"):
                    raise ValueError("Tarifa desconocida.")
                direct = tariff == "IREKS"
            price_field = "precio_fabricante" if direct else "precio_distribuidor"
            products = session.exec(select(IngredienteIreks).where(
                IngredienteIreks.articulo_status_activo == True,  # noqa: E712
            ).order_by(IngredienteIreks.articulo_descripcion)).all()
            rates = session.exec(select(TarifaPrecioIreks).where(
                TarifaPrecioIreks.tarifa_ano == year,
            ).order_by(TarifaPrecioIreks.id)).all()
            prices = {rate.articulo_id: Decimal(str(getattr(rate, price_field))) for rate in rates}
            codes = {}
            if customer.distribuidor_id:
                refs = session.exec(select(ReferenciaDistribuidor).where(
                    ReferenciaDistribuidor.distribuidor_id == customer.distribuidor_id,
                ))
                codes = {ref.articulo_id: ref.articulo_referencia_distribuidor for ref in refs}
            result = []
            for product in products:
                price = prices.get(product.articulo_id)
                if price is not None and (not price.is_finite() or price <= 0):
                    price = None
                label = f"{product.articulo_referencia} · {product.articulo_descripcion}"
                kg = Decimal(str(product.articulo_envase_peso_total))
                if kg <= 0:
                    kg = Decimal(str(product.articulo_envase_cantidad)) * Decimal(str(product.articulo_envase_peso))
                price_kg = None
                if price is not None and kg > 0:
                    price_kg = (price / kg).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                name = product.articulo_descripcion or product.articulo_referencia
                if kg > 0:
                    weight = format(kg.normalize(), "f").replace(".", ",")
                    name += f" · {weight} kg"
                result.append(ForecastProduct(
                    label, price, product.articulo_id, name,
                    codes.get(product.articulo_id, ""), price_kg,
                ))
            return "IREKS" if direct else "Distribuidor", result

    def lots(self, article_id: str) -> list[ForecastLot]:
        if not article_id:
            return []
        with Session(self.engine) as session:
            moves = session.exec(select(AlmacenMovimiento).where(
                AlmacenMovimiento.articulo_id == article_id,
            )).all()
            warehouses = {w.almacen_id: w.almacen_nombre for w in session.exec(select(AlmacenCatalogo))}
        by_warehouse = {}
        for move in moves:
            by_warehouse.setdefault(move.almacen_id, []).append(move)
        result = []
        for warehouse_id, warehouse_moves in by_warehouse.items():
            for row in compute_current_stock_rows(warehouse_moves):
                result.append(ForecastLot(
                    warehouse_id, warehouses.get(warehouse_id) or warehouse_id or "Sin almacén",
                    row["lote"], row["caducidad"], Decimal(str(row["cantidad"])),
                ))
        return sorted(result, key=lambda lot: (lot.expiry or date.max, lot.warehouse_name, lot.lot))

    @staticmethod
    def amount(quantity: int, price: Decimal | None) -> Decimal | None:
        if quantity <= 0:
            raise ValueError("La cantidad debe ser positiva.")
        if price is None:
            return None
        if not price.is_finite() or price <= 0:
            raise ValueError("El precio de tarifa debe ser positivo y finito.")
        return (Decimal(quantity) * price).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def restore_forecast_lines(snapshot):
    """Read saved values independently of current prices and inventory."""
    def number(value):
        return None if value == "Pendiente" else Decimal(value.replace(",", "."))

    def day(value):
        return None if value == "Pendiente" else datetime.strptime(value, "%d/%m/%Y").date()

    identities = snapshot.get("identities")
    for index, values in enumerate(snapshot["rows"]):
        fields = dict(zip(snapshot["headers"], values, strict=True))
        name = fields["Producto IREKS"]
        code = fields["Cód. distribuidor"]
        # Older snapshots only stored the visible product and lot details.
        identity = identities[index] if identities else {}
        product = ForecastProduct(
            identity.get("label", name), number(fields["Tarifa €/envase"]),
            identity.get("article_id", f"legacy:{code}:{name}"), name,
            "" if code == "—" else code, number(fields["€/kg"]),
        )
        expiry = day(fields["Caducidad"])
        available = number(fields["Stock consultado"])
        lot = None
        if available is not None:
            lot = ForecastLot(
                identity.get("warehouse_id", ""), "", fields["Lote"], expiry, available,
                datetime.strptime(fields["Fecha de consulta"], "%d/%m/%Y %H:%M"),
            )
        yield product, lot, int(fields["Envases"]), day(fields["Entrega prevista"]), expiry

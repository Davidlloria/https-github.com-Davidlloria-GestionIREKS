from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from math import isfinite
from typing import Any, cast

from sqlalchemy import func
from sqlmodel import Session, col, select

from app.core.database import engine
from app.core.units import weight_in_kg
from app.models import IngredienteIreks, IngredienteStd, MateriaPrimaPrecio, MateriaPrimaValorNutricional, Receta, RecetaLinea
from app.repositories.recipe_repository import CustomerRecipePrice, RecipeAggregate
from app.services.customer_product_promotion_service import CustomerProductPromotionService
from app.services.recipe_calculation_service import CalculationResult
from app.services.recipe_scaling_service import ScaleMode, ScalingResult
from app.viewmodels import IngredientChoice, RecipeViewModel


@dataclass(frozen=True)
class CatalogIngredientPrice:
    price_per_kg: float | None
    price_date: date | None
    format_price: float
    format_description: str = ""


class RecipeService:
    def __init__(self, promotion_service: CustomerProductPromotionService | None = None) -> None:
        self.vm = RecipeViewModel()
        self.promotion_service = promotion_service or CustomerProductPromotionService(db_engine=engine)

    def search_ingredients(self, term: str = "") -> list[IngredientChoice]:
        with Session(engine) as session:
            return self.vm.search_ingredients(session, term)

    def list_recipes(self, term: str = "", cliente_id: str | None = None, es_base: bool | None = None) -> list[Receta]:
        with Session(engine) as session:
            return self.vm.list_recipes(session, term=term, cliente_id=cliente_id, es_base=es_base)

    def list_customer_ingredient_prices(
        self, origin: str, ingredient_id: int | None, ingredient_code: str, ingredient_name: str,
    ) -> list[CustomerRecipePrice]:
        with Session(engine) as session:
            return self.vm.recipe_repo.list_customer_ingredient_prices(
                session, origin, ingredient_id, ingredient_code, ingredient_name,
            )

    def list_catalog_ingredient_prices(self, ingredient_code: str, ingredient_name: str) -> list[CatalogIngredientPrice]:
        code = ingredient_code.strip().lower()
        name = " ".join(ingredient_name.casefold().split())
        if not code and not name:
            return []
        with Session(engine) as session:
            stmt = select(IngredienteStd)
            if code:
                stmt = stmt.where(func.lower(func.trim(col(IngredienteStd.articulo_referencia_distribuidor))) == code)
            matches = list(session.exec(stmt))
            if name and (not code or len(matches) > 1):
                matches = [item for item in matches if " ".join(item.nombre.casefold().split()) == name]
            if len(matches) != 1:
                return []
            article = matches[0]
            weight = weight_in_kg(article.formato_cantidad, article.formato_unidad)
            format_description = " ".join(filter(None, (
                f"{article.formato_cantidad:g}" if article.formato_cantidad > 0 else "",
                article.formato_unidad.strip() if article.formato_cantidad > 0 else "",
                article.formato.strip(),
            )))
            history = session.exec(
                select(MateriaPrimaPrecio)
                .where(col(MateriaPrimaPrecio.articulo_id) == article.articulo_id, col(MateriaPrimaPrecio.costo_neto) > 0)
                .order_by(col(MateriaPrimaPrecio.fecha_precio).desc(), col(MateriaPrimaPrecio.id).desc())
            )
            prices: dict[float, CatalogIngredientPrice] = {}
            saved_prices = [(row.costo_neto, row.fecha_precio) for row in history]
            if not saved_prices:
                saved_prices.append((article.pvp_formato, None))
            for format_price, day in saved_prices:
                if not isfinite(format_price) or format_price <= 0:
                    continue
                if weight:
                    price = format_price / weight
                    if isfinite(price) and price > 0:
                        prices.setdefault(price, CatalogIngredientPrice(price, day, format_price, format_description))
                else:
                    prices.setdefault(format_price, CatalogIngredientPrice(None, day, format_price, format_description))
            return list(prices.values())

    def list_customers(self) -> list[Any]:
        with Session(engine) as session:
            return self.vm.list_customers(session)

    def search_customers(self, term: str = "") -> list[Any]:
        with Session(engine) as session:
            return self.vm.search_customers(session, term)

    def get_recipe(self, recipe_id: int, *, sync_categories: bool = False) -> RecipeAggregate | None:
        with Session(engine) as session:
            aggregate = self.vm.get_recipe(session, recipe_id)
            if aggregate and sync_categories:
                aggregate.lineas = self.vm.sync_line_categories(session, aggregate.lineas)
        return aggregate

    def sync_line_categories(self, lineas: list[RecetaLinea]) -> list[RecetaLinea]:
        with Session(engine) as session:
            return self.vm.sync_line_categories(session, lineas)

    def calculate(self, receta: Receta, lineas: list[RecetaLinea], *, sync_categories: bool = False) -> CalculationResult:
        if sync_categories:
            lineas = self.sync_line_categories(lineas)
        lineas = self.promotion_service.apply_to_lines(receta.cliente_id, lineas)
        return self.vm.calculate(receta, lineas)

    def build_process_cost_sheet(
        self,
        lineas: list[RecetaLinea],
        process_name: str = "Masa final",
    ) -> list[RecetaLinea]:
        return self.vm.calc_service.build_process_cost_sheet(lineas, process_name)

    def suggest_baking_loss(self, lineas: list[RecetaLinea], final_process: str, piece_weight_g: float) -> float | None:
        return self.vm.calc_service.suggest_baking_loss(lineas, final_process, piece_weight_g)

    def scale_recipe(
        self,
        receta: Receta,
        lineas: list[RecetaLinea],
        mode: ScaleMode,
        target_value_g: float,
        *,
        sync_categories: bool = False,
    ) -> ScalingResult:
        if sync_categories:
            lineas = self.sync_line_categories(lineas)
        return self.vm.scale_recipe(receta, lineas, mode, target_value_g)

    def save_recipe(self, receta: Receta, lineas: list[RecetaLinea], *, sync_categories: bool = False) -> RecipeAggregate:
        if sync_categories:
            lineas = self.sync_line_categories(lineas)
        lineas = self.promotion_service.apply_to_lines(receta.cliente_id, lineas)
        result = self.vm.calculate(receta, lineas)
        with Session(engine) as session:
            return self.vm.save_recipe(session, result.receta, result.lineas)

    def save_version(self, receta: Receta, lineas: list[RecetaLinea], comentario: str = "") -> None:
        with Session(engine) as session:
            self.vm.save_version(session, receta, lineas, comentario)

    def duplicate_recipe(self, recipe_id: int, target_cliente_id: str | None = None) -> RecipeAggregate:
        with Session(engine) as session:
            cloned = self.vm.duplicate_recipe(session, recipe_id, target_cliente_id)
        recalculated = self.calculate(cloned.receta, cloned.lineas)
        return self.save_recipe(recalculated.receta, recalculated.lineas)

    def delete_recipe(self, recipe_id: int) -> bool:
        with Session(engine) as session:
            return self.vm.delete_recipe(session, recipe_id)

    def update_recipe_customer(self, recipe_id: int, customer_id: str) -> bool:
        with Session(engine) as session:
            updated = self.vm.update_recipe_customer(session, recipe_id, customer_id)
        if not updated:
            return False
        aggregate = self.get_recipe(recipe_id)
        if aggregate is not None:
            recalculated = self.calculate(aggregate.receta, aggregate.lineas)
            self.save_recipe(recalculated.receta, recalculated.lineas)
        return True

    def list_customer_promotions(self, customer_id: str):
        return self.promotion_service.list_for_customer(customer_id)

    def save_customer_promotion(self, **payload):
        return self.promotion_service.save(**payload)

    def delete_customer_promotion(self, promotion_id: int) -> bool:
        return self.promotion_service.delete(promotion_id)

    def std_prices_by_code(self) -> dict[str, float]:
        with Session(engine) as session:
            std_items = list(session.exec(select(IngredienteStd)))
            articulo_ids = [str(item.articulo_id or "").strip() for item in std_items if str(item.articulo_id or "").strip()]
            latest_price_by_articulo: dict[str, float] = {}
            if articulo_ids:
                price_rows = list(
                    session.exec(
                        select(MateriaPrimaPrecio)
                        .where(cast(Any, MateriaPrimaPrecio.articulo_id).in_(articulo_ids))
                        .order_by(
                            MateriaPrimaPrecio.articulo_id,
                            cast(Any, MateriaPrimaPrecio.fecha_precio).desc(),
                            cast(Any, MateriaPrimaPrecio.id).desc(),
                        )
                    )
                )
                for row in price_rows:
                    aid = str(getattr(row, "articulo_id", "") or "").strip()
                    if aid and aid not in latest_price_by_articulo:
                        latest_price_by_articulo[aid] = float(getattr(row, "costo_neto", 0.0) or 0.0)

        prices: dict[str, float] = {}
        for item in std_items:
            code = (item.codigo or "").strip().lower()
            if not code:
                continue
            articulo_id = str(item.articulo_id or "").strip()
            precio_formato = float(latest_price_by_articulo.get(articulo_id, 0.0) or 0.0)
            cantidad = float(getattr(item, "formato_cantidad", 0.0) or 0.0)
            if precio_formato > 0 and cantidad > 0:
                prices[code] = precio_formato / cantidad
            else:
                prices[code] = float(getattr(item, "precio_kg", 0.0) or 0.0)
        return prices

    def nutrition_lookup(
        self,
        ireks_codes: set[str],
        std_codes: set[str],
        unknown_codes: set[str],
        ireks_names: set[str] | None = None,
        std_names: set[str] | None = None,
    ) -> tuple[dict[str, str], dict[str, str], dict[str, MateriaPrimaValorNutricional]]:
        ireks_by_code: dict[str, str] = {}
        std_by_code: dict[str, str] = {}
        nutrition_by_articulo: dict[str, MateriaPrimaValorNutricional] = {}
        with Session(engine) as session:
            all_ireks_codes = set(ireks_codes) | set(unknown_codes)
            if all_ireks_codes:
                rows = list(
                    session.exec(
                        select(IngredienteIreks).where(
                            func.lower(cast(Any, IngredienteIreks.articulo_referencia)).in_({code.lower() for code in all_ireks_codes})
                        )
                    )
                )
                ireks_by_code = {
                    str(getattr(row, "articulo_referencia", "") or "").strip().lower(): str(getattr(row, "articulo_id", "") or "").strip()
                    for row in rows
                    if str(getattr(row, "articulo_referencia", "") or "").strip()
                    and str(getattr(row, "articulo_id", "") or "").strip()
                }
            if ireks_names:
                rows = list(
                    session.exec(
                        select(IngredienteIreks).where(
                            func.lower(cast(Any, IngredienteIreks.articulo_descripcion)).in_({name.lower() for name in ireks_names})
                        )
                    )
                )
                for row in rows:
                    name_key = str(getattr(row, "articulo_descripcion", "") or "").strip().lower()
                    articulo_id = str(getattr(row, "articulo_id", "") or "").strip()
                    if name_key and articulo_id and name_key not in ireks_by_code:
                        ireks_by_code[name_key] = articulo_id
            all_std_codes = set(std_codes) | set(unknown_codes)
            if all_std_codes:
                rows = list(
                    session.exec(
                        select(IngredienteStd).where(
                            func.lower(cast(Any, IngredienteStd.articulo_referencia_distribuidor)).in_(
                                {code.lower() for code in all_std_codes}
                            )
                        )
                    )
                )
                std_by_code = {
                    str(getattr(row, "articulo_referencia_distribuidor", "") or "").strip().lower(): str(getattr(row, "articulo_id", "") or "").strip()
                    for row in rows
                    if str(getattr(row, "articulo_referencia_distribuidor", "") or "").strip()
                    and str(getattr(row, "articulo_id", "") or "").strip()
                }
            if std_names:
                rows = list(
                    session.exec(
                        select(IngredienteStd).where(
                            func.lower(cast(Any, IngredienteStd.articulo_descripcion)).in_({name.lower() for name in std_names})
                        )
                    )
                )
                for row in rows:
                    name_key = str(getattr(row, "articulo_descripcion", "") or "").strip().lower()
                    articulo_id = str(getattr(row, "articulo_id", "") or "").strip()
                    if name_key and articulo_id and name_key not in std_by_code:
                        std_by_code[name_key] = articulo_id

            articulo_ids = set(ireks_by_code.values()) | set(std_by_code.values())
            if articulo_ids:
                nutrition_rows = list(
                    session.exec(
                        select(MateriaPrimaValorNutricional).where(cast(Any, MateriaPrimaValorNutricional.articulo_id).in_(articulo_ids))
                    )
                )
                nutrition_by_articulo = {
                    str(getattr(row, "articulo_id", "") or "").strip(): row
                    for row in nutrition_rows
                    if str(getattr(row, "articulo_id", "") or "").strip()
                }
        return ireks_by_code, std_by_code, nutrition_by_articulo

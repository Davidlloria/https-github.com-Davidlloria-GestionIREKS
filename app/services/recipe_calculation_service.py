import json
from dataclasses import dataclass, field
from math import isfinite, log2

from app.models import Receta, RecetaLinea


@dataclass
class ValidationIssue:
    level: str
    message: str


@dataclass
class CalculationResult:
    receta: Receta
    lineas: list[RecetaLinea]
    issues: list[ValidationIssue] = field(default_factory=list)


@dataclass
class _ProcessStats:
    harina_g: float = 0.0
    liquido_g: float = 0.0
    masa_g: float = 0.0
    coste: float = 0.0


class RecipeCalculationService:
    def _formula_flour(self, lineas: list[RecetaLinea]) -> float:
        # Count raw flour once, even when its process is consumed by another.
        return sum(
            max(float(line.cantidad_base_g or 0.0), 0.0)
            for line in lineas
            if self._line_type(line) == "ingrediente" and line.es_harina
        )

    @staticmethod
    def _effective_price(linea: RecetaLinea) -> float:
        promotional = float(getattr(linea, "precio_kg_efectivo_snapshot", 0.0) or 0.0)
        return promotional if promotional > 0 else float(getattr(linea, "precio_kg_snapshot", 0.0) or 0.0)

    def _normalize_process_name(self, value: str | None) -> str:
        text = str(value or "").strip()
        return text if text else "Masa final"

    def _line_type(self, linea: RecetaLinea) -> str:
        raw = str(getattr(linea, "tipo_linea", "") or "").strip().lower()
        return raw if raw in {"ingrediente", "proceso"} else "ingrediente"

    def _ordered_processes(self, lineas: list[RecetaLinea]) -> list[str]:
        names: list[str] = []
        for linea in lineas:
            name = self._normalize_process_name(getattr(linea, "proceso_nombre", ""))
            if name not in names:
                names.append(name)
        if "Masa final" not in names:
            names.append("Masa final")
        return names

    def _compute_process_stats(
        self,
        process_name: str,
        lineas: list[RecetaLinea],
        stats_by_process: dict[str, _ProcessStats],
        resolving: set[str],
    ) -> _ProcessStats:
        cached = stats_by_process.get(process_name)
        if cached is not None:
            return cached
        if process_name in resolving:
            return _ProcessStats()
        resolving.add(process_name)
        stats = _ProcessStats()
        process_lines = [
            line
            for line in lineas
            if self._normalize_process_name(getattr(line, "proceso_nombre", "")) == process_name
        ]
        for linea in process_lines:
            qty = float(getattr(linea, "cantidad_base_g", 0.0) or 0.0)
            if qty < 0:
                qty = 0.0
            if self._line_type(linea) == "proceso":
                source = self._normalize_process_name(getattr(linea, "proceso_origen_nombre", ""))
                source_stats = self._compute_process_stats(source, lineas, stats_by_process, resolving)
                source_masa = float(getattr(source_stats, "masa_g", 0.0) or 0.0) if source_stats else 0.0
                if source_stats and source_masa > 0:
                    ratio = qty / source_masa
                    stats.harina_g += float(source_stats.harina_g or 0.0) * ratio
                    stats.liquido_g += float(source_stats.liquido_g or 0.0) * ratio
                    stats.coste += float(source_stats.coste or 0.0) * ratio
                    stats.masa_g += qty
                else:
                    stats.masa_g += qty
                continue

            if bool(getattr(linea, "es_harina", False)):
                stats.harina_g += qty
            if bool(getattr(linea, "es_liquido", False)):
                stats.liquido_g += qty
            eur_kg = self._effective_price(linea)
            if eur_kg > 0:
                stats.coste += (qty * eur_kg) / 1000.0
            stats.masa_g += qty
        resolving.remove(process_name)
        stats_by_process[process_name] = stats
        return stats

    def process_stats(self, lineas: list[RecetaLinea]) -> dict[str, _ProcessStats]:
        """Calcula cada proceso resolviendo antes todos sus procesos origen."""
        stats_by_process: dict[str, _ProcessStats] = {}
        for process_name in self._ordered_processes(lineas):
            self._compute_process_stats(process_name, lineas, stats_by_process, set())
        return stats_by_process

    def suggest_baking_loss(self, lineas: list[RecetaLinea], process_name: str, piece_weight_g: float) -> float | None:
        if not isfinite(piece_weight_g) or piece_weight_g <= 0:
            return None
        stats = self.process_stats(lineas).get(process_name)
        if stats is None or stats.harina_g <= 0 or stats.liquido_g <= 0:
            return None
        hydration = stats.liquido_g / stats.harina_g * 100
        # Rounded interpolation of the 500 g straight-dough trials, Puhr and D'Appolonia (1992), Table II.
        # Approximate anchors: 54% hydration / 13.4% loss and 73% hydration / 16.1% loss.
        hydration = min(73.0, max(54.0, hydration))
        reference_loss = 13.4 + (hydration - 54) * (16.1 - 13.4) / (73 - 54)
        # IREKS notes higher relative losses in smaller pieces. Use a bounded rule of thumb,
        # two percentage points per doubling of weight, anchored to the 500 g trials.
        weight = min(2000.0, max(100.0, piece_weight_g))
        return round(reference_loss - 2 * log2(weight / 500))

    def build_process_cost_sheet(
        self,
        lineas: list[RecetaLinea],
        process_name: str = "Masa final",
    ) -> list[RecetaLinea]:
        """Devuelve las líneas directas del proceso con subprocesos valorizados."""
        target = self._normalize_process_name(process_name)
        stats_by_process = self.process_stats(lineas)
        total_flour = self._formula_flour(lineas)
        cost_sheet: list[RecetaLinea] = []
        for source_line in lineas:
            if self._normalize_process_name(getattr(source_line, "proceso_nombre", "")) != target:
                continue
            line = RecetaLinea(**source_line.model_dump())
            qty = max(float(getattr(line, "cantidad_base_g", 0.0) or 0.0), 0.0)
            if self._line_type(line) == "proceso":
                source = self._normalize_process_name(getattr(line, "proceso_origen_nombre", ""))
                source_stats = stats_by_process.get(source, _ProcessStats())
                source_mass = float(source_stats.masa_g or 0.0)
                price_kg = (float(source_stats.coste or 0.0) / source_mass * 1000.0) if source_mass > 0 else 0.0
                flour_equivalent = (
                    float(source_stats.harina_g or 0.0) * qty / source_mass if source_mass > 0 else 0.0
                )
                line.precio_kg_snapshot = price_kg
                line.precio_kg_efectivo_snapshot = price_kg
                line.porcentaje_panadero = flour_equivalent / total_flour * 100.0 if total_flour > 0 else 0.0
            else:
                line.porcentaje_panadero = qty / total_flour * 100.0 if total_flour > 0 else 0.0
            effective_price = self._effective_price(line)
            line.coste_linea = qty * effective_price / 1000.0
            cost_sheet.append(line)
        return cost_sheet

    def calculate(self, receta: Receta, lineas: list[RecetaLinea]) -> CalculationResult:
        issues: list[ValidationIssue] = []
        process_order = self._ordered_processes(lineas)
        stats_by_process = self.process_stats(lineas)
        formula_flour = self._formula_flour(lineas)
        try:
            metadata = json.loads(receta.parametros_elaboracion_json or "{}")
        except (ValueError, TypeError):
            metadata = {}
        primary = metadata.get("recipe_primary_process", "Masa final") if isinstance(metadata, dict) else "Masa final"
        principal = primary if primary in stats_by_process else process_order[0]
        principal_stats = stats_by_process.get(principal, _ProcessStats())
        total_harinas = float(principal_stats.harina_g or 0.0)
        total_liquidos = float(principal_stats.liquido_g or 0.0)

        if total_harinas <= 0:
            issues.append(ValidationIssue(level="error", message="La receta debe tener al menos una harina."))

        if receta.numero_piezas <= 0:
            issues.append(ValidationIssue(level="error", message="El numero de piezas debe ser mayor que 0."))

        for linea in lineas:
            linea.proceso_nombre = self._normalize_process_name(getattr(linea, "proceso_nombre", ""))
            if self._line_type(linea) == "proceso":
                source = self._normalize_process_name(getattr(linea, "proceso_origen_nombre", ""))
                linea.proceso_origen_nombre = source
                if source == linea.proceso_nombre:
                    issues.append(
                        ValidationIssue(
                            level="error",
                            message=f"Linea {linea.orden}: un proceso no puede consumir su propio proceso origen.",
                        )
                    )
                qty_source = float(getattr(linea, "cantidad_origen_g", 0.0) or 0.0)
                if qty_source <= 0:
                    qty_source = float(getattr(linea, "cantidad_base_g", 0.0) or 0.0)
                linea.cantidad_origen_g = max(qty_source, 0.0)
                linea.cantidad_base_g = linea.cantidad_origen_g
                if source not in stats_by_process:
                    issues.append(
                        ValidationIssue(
                            level="warning",
                            message=f"Linea {linea.orden}: proceso origen '{source}' no encontrado.",
                        )
                    )
                source_stats = stats_by_process.get(source)
                source_masa = float(getattr(source_stats, "masa_g", 0.0) or 0.0) if source_stats else 0.0
                harina_equiv = 0.0
                if source_stats and source_masa > 0:
                    harina_equiv = float(source_stats.harina_g or 0.0) * (linea.cantidad_base_g / source_masa)
                linea.porcentaje_panadero = ((harina_equiv / formula_flour) * 100) if formula_flour > 0 else 0.0
                continue

            if linea.ingrediente_id is None and not linea.nombre_mostrado:
                issues.append(ValidationIssue(level="warning", message=f"Linea {linea.orden}: sin ingrediente asignado."))

            if linea.precio_kg_snapshot <= 0:
                issues.append(ValidationIssue(level="warning", message=f"Linea {linea.orden}: ingrediente sin precio."))

            # All processes share the formula's flour base (100% in total).
            qty = float(linea.cantidad_base_g or 0.0)
            linea.porcentaje_panadero = ((qty / formula_flour) * 100) if formula_flour > 0 else 0.0

        total_panadero = sum(linea.porcentaje_panadero for linea in lineas)
        if total_panadero <= 0:
            issues.append(ValidationIssue(level="error", message="El total de porcentaje panadero no puede ser 0."))

        principal_mass = float(principal_stats.masa_g or 0.0)
        masa_objetivo = receta.masa_final_deseada_g if receta.masa_final_deseada_g > 0 else principal_mass

        for linea in lineas:
            linea.cantidad_calculada_g = (
                masa_objetivo * linea.porcentaje_panadero / total_panadero if total_panadero > 0 else 0
            )
            if self._line_type(linea) == "proceso":
                source = self._normalize_process_name(getattr(linea, "proceso_origen_nombre", ""))
                source_stats = stats_by_process.get(source)
                source_masa = float(getattr(source_stats, "masa_g", 0.0) or 0.0) if source_stats else 0.0
                cost_per_g = (float(source_stats.coste or 0.0) / source_masa) if source_stats and source_masa > 0 else 0.0
                linea.coste_linea = float(linea.cantidad_calculada_g or 0.0) * cost_per_g
            else:
                base_price = float(linea.precio_kg_snapshot or 0.0)
                effective_price = self._effective_price(linea)
                linea.precio_kg_efectivo_snapshot = effective_price
                linea.coste_sin_promocion = (linea.cantidad_calculada_g * base_price) / 1000
                linea.coste_linea = (linea.cantidad_calculada_g * effective_price) / 1000
                linea.ahorro_promocion = max(linea.coste_sin_promocion - linea.coste_linea, 0.0)

        scale = (float(masa_objetivo or 0.0) / principal_mass) if principal_mass > 0 else 0.0
        coste_total = float(principal_stats.coste or 0.0) * scale
        masa_total = principal_mass * scale
        hidratacion = (total_liquidos / total_harinas * 100) if total_harinas > 0 else 0

        if hidratacion < 45 or hidratacion > 95:
            issues.append(
                ValidationIssue(level="warning", message=f"Hidratacion anomala detectada: {hidratacion:.2f}%")
            )

        receta.total_harinas_g = total_harinas
        receta.total_liquidos_g = total_liquidos
        receta.hidratacion_pct = hidratacion
        receta.total_porcentaje_panadero = total_panadero
        receta.masa_total_g = masa_total
        receta.coste_total = coste_total
        receta.coste_kg = coste_total / (masa_total / 1000) if masa_total > 0 else 0
        receta.coste_pieza = coste_total / receta.numero_piezas if receta.numero_piezas > 0 else 0

        return CalculationResult(receta=receta, lineas=lineas, issues=issues)

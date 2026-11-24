from math import isfinite


def weight_in_kg(quantity: float, unit: str) -> float | None:
    factor = {"kg": 1, "g": 0.001}.get(unit.strip().lower())
    return quantity * factor if factor and isfinite(quantity) and quantity > 0 else None

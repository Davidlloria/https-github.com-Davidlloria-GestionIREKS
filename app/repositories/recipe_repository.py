from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from itertools import chain
from math import isfinite

from sqlalchemy import desc, func
from sqlalchemy.dialects.sqlite import insert
from sqlmodel import Session, col, delete, or_, select

from app.models import Cliente, MateriaPrimaPrecioCliente, Receta, RecetaLinea, RecetaVersion


@dataclass
class RecipeAggregate:
    receta: Receta
    lineas: list[RecetaLinea]


@dataclass(frozen=True)
class CustomerRecipePrice:
    price_per_kg: float
    customer_name: str
    recipe_name: str


class RecipeRepository:
    def list_customer_ingredient_prices(
        self, session: Session, origin: str, ingredient_id: int | None, ingredient_code: str, ingredient_name: str,
    ) -> list[CustomerRecipePrice]:
        code = ingredient_code.strip().lower()
        name = " ".join(ingredient_name.casefold().split())
        if origin not in {"ireks", "std"}:
            return []
        if not code and not (ingredient_id if origin == "ireks" else name):
            return []

        stmt = (
            select(
                RecetaLinea.precio_kg_snapshot,
                Cliente.cliente_id,
                Cliente.cliente_nombre_comercial,
                Cliente.cliente_nombre_fiscal,
                Receta.nombre,
                RecetaLinea.codigo_ingrediente,
                RecetaLinea.nombre_mostrado,
            )
            .join(Receta, col(Receta.id) == col(RecetaLinea.receta_id))
            .join(Cliente, col(Cliente.cliente_id) == col(Receta.cliente_id))
            .where(
                col(Receta.es_base).is_(False),
                col(RecetaLinea.tipo_origen) == origin,
                col(RecetaLinea.tipo_linea) == "ingrediente",
                col(RecetaLinea.precio_kg_snapshot) > 0,
            )
            .order_by(col(Receta.updated_at).desc(), col(Receta.id).desc(), col(RecetaLinea.orden))
        )
        if origin == "ireks":
            matching_code = func.lower(func.trim(col(RecetaLinea.codigo_ingrediente))) == code
            matching_product = matching_code
            if ingredient_id:
                stored_id = col(RecetaLinea.ingrediente_id)
                matching_product = stored_id == ingredient_id
                if code:
                    missing_id = or_(stored_id.is_(None), stored_id == 0)
                    matching_product = or_(matching_product, matching_code & missing_id)
            stmt = stmt.where(matching_product)

        rows = session.exec(stmt)
        history = ()
        if origin == "std":
            history_code = col(MateriaPrimaPrecioCliente.codigo)
            history_name = col(MateriaPrimaPrecioCliente.nombre)
            matching_history = history_name == name
            if code:
                matching_history = history_code == code
                if name:
                    matching_history = or_(matching_history, (history_code == "") & (history_name == name))
            history = session.exec(
                select(
                    MateriaPrimaPrecioCliente.precio_kg,
                    Cliente.cliente_id,
                    Cliente.cliente_nombre_comercial,
                    Cliente.cliente_nombre_fiscal,
                    MateriaPrimaPrecioCliente.formula,
                    MateriaPrimaPrecioCliente.codigo,
                    MateriaPrimaPrecioCliente.nombre,
                )
                .join(Cliente, col(Cliente.cliente_id) == col(MateriaPrimaPrecioCliente.cliente_id))
                .where(matching_history)
                .order_by(col(MateriaPrimaPrecioCliente.fecha_registro).desc(), col(MateriaPrimaPrecioCliente.id).desc())
            )

        prices: dict[tuple[float, str], CustomerRecipePrice] = {}
        for price, customer_id, commercial_name, legal_name, recipe_name, stored_code, stored_name in chain(rows, history):
            if origin == "std":
                stored_code = stored_code.strip().lower()
                if code and stored_code:
                    matches = code == stored_code
                else:
                    matches = bool(name) and name == " ".join(stored_name.casefold().split())
                if not matches:
                    continue
            key = (price, customer_id if origin == "std" else "")
            if key not in prices:
                prices[key] = CustomerRecipePrice(
                    price, commercial_name.strip() or legal_name.strip() or "Cliente sin nombre", recipe_name,
                )
        return list(prices.values())

    def list(
        self,
        session: Session,
        term: str = "",
        cliente_id: str | None = None,
        es_base: bool | None = None,
    ) -> list[Receta]:
        stmt = select(Receta).distinct()
        if term.strip():
            like_term = f"%{term.strip()}%"
            stmt = stmt.outerjoin(RecetaLinea, col(RecetaLinea.receta_id) == col(Receta.id)).where(
                or_(
                    col(Receta.nombre).like(like_term),
                    col(Receta.codigo_receta).like(like_term),
                    col(RecetaLinea.codigo_ingrediente).like(like_term),
                    col(RecetaLinea.nombre_mostrado).like(like_term),
                    col(RecetaLinea.familia).like(like_term),
                    col(RecetaLinea.subfamilia).like(like_term),
                )
            )
        if cliente_id:
            stmt = stmt.where(col(Receta.cliente_id) == cliente_id)
        if es_base is not None:
            stmt = stmt.where(col(Receta.es_base) == es_base)
        stmt = stmt.order_by(desc(col(Receta.updated_at)))
        return list(session.exec(stmt))

    def get(self, session: Session, receta_id: int) -> RecipeAggregate | None:
        receta = session.get(Receta, receta_id)
        if not receta:
            return None
        lineas = list(
            session.exec(
                select(RecetaLinea).where(col(RecetaLinea.receta_id) == receta_id).order_by(col(RecetaLinea.orden))
            )
        )
        return RecipeAggregate(receta=receta, lineas=lineas)

    def save(self, session: Session, receta: Receta, lineas: list[RecetaLinea]) -> RecipeAggregate:
        now = datetime.now(UTC)
        payload = receta.model_dump(exclude={"id", "created_at", "updated_at"})
        existing = session.get(Receta, receta.id) if receta.id is not None else None
        if existing is not None:
            self._preserve_customer_prices(session, existing)
            target = existing
            for key, value in payload.items():
                setattr(target, key, value)
        else:
            target = Receta(**payload)
            target.created_at = now
        target.updated_at = now
        session.add(target)

        session.flush()
        self._record_customer_prices(session, target, lineas)
        session.execute(delete(RecetaLinea).where(col(RecetaLinea.receta_id) == (target.id or 0)))
        session.flush()
        for idx, linea in enumerate(lineas, start=1):
            line_payload = linea.model_dump(exclude={"id", "receta_id", "orden"})
            new_line = RecetaLinea(
                receta_id=target.id or 0,
                orden=idx,
                **line_payload,
            )
            session.add(new_line)
        session.commit()
        return self.get(session, target.id)  # type: ignore[arg-type]

    def _preserve_customer_prices(self, session: Session, recipe: Receta) -> None:
        if not recipe.cliente_id or recipe.es_base:
            return
        lines = list(session.exec(select(RecetaLinea).where(
            col(RecetaLinea.receta_id) == recipe.id,
            col(RecetaLinea.tipo_origen) == "std",
            col(RecetaLinea.tipo_linea) == "ingrediente",
            col(RecetaLinea.precio_kg_snapshot) > 0,
        )))
        self._record_customer_prices(session, recipe, lines)

    def _record_customer_prices(self, session: Session, recipe: Receta, lines: list[RecetaLinea]) -> None:
        if not recipe.cliente_id or recipe.es_base:
            return
        records = []
        for line in lines:
            price = line.precio_kg_snapshot
            if line.tipo_origen != "std" or line.tipo_linea != "ingrediente" or not isfinite(price) or price <= 0:
                continue
            code = line.codigo_ingrediente.strip().lower()
            name = " ".join(line.nombre_mostrado.casefold().split())
            if not code and not name:
                continue
            records.append(dict(
                cliente_id=recipe.cliente_id,
                clave_materia_prima=f"ref:{code}" if code else f"nombre:{name}",
                codigo=code,
                nombre=name,
                precio_kg=price,
                formula=recipe.nombre,
                fecha_registro=recipe.updated_at,
            ))
        if records:
            stmt = insert(MateriaPrimaPrecioCliente).on_conflict_do_nothing(
                index_elements=["cliente_id", "clave_materia_prima", "precio_kg"],
            )
            session.execute(stmt, records)

    def delete(self, session: Session, receta_id: int) -> bool:
        receta = session.get(Receta, receta_id)
        if not receta:
            return False
        self._preserve_customer_prices(session, receta)
        session.execute(delete(RecetaLinea).where(col(RecetaLinea.receta_id) == receta_id))
        session.delete(receta)
        session.commit()
        return True

    def update_customer(self, session: Session, receta_id: int, cliente_id: str) -> bool:
        receta = session.get(Receta, receta_id)
        if receta is None:
            return False
        self._preserve_customer_prices(session, receta)
        receta.cliente_id = cliente_id
        receta.updated_at = datetime.now(UTC)
        session.add(receta)
        session.commit()
        return True

    def save_version(
        self,
        session: Session,
        receta: Receta,
        lineas: list[RecetaLinea],
        comentario: str = "",
    ) -> RecetaVersion:
        payload = {
            "receta": {k: v for k, v in receta.model_dump().items() if k not in {"id", "created_at", "updated_at"}},
            "lineas": [linea.model_dump() for linea in lineas],
        }
        version = RecetaVersion(
            receta_id=receta.id or 0,
            version=receta.version,
            snapshot_json=json.dumps(payload, ensure_ascii=False),
            comentario=comentario,
        )
        session.add(version)
        session.commit()
        session.refresh(version)
        return version

from datetime import datetime

from sqlmodel import SQLModel, Session, create_engine, select

from app.models import Cliente, MateriaPrimaPrecioCliente, Receta, RecetaLinea
from app.repositories.recipe_repository import CustomerRecipePrice, RecipeRepository
from app.services import recipe_service


def test_customer_ireks_prices_use_saved_base_prices_and_product_identity(monkeypatch):
    db_engine = create_engine("sqlite://")
    monkeypatch.setattr(recipe_service, "engine", db_engine)
    SQLModel.metadata.create_all(db_engine)
    with Session(db_engine) as session:
        session.add_all([
            Cliente(cliente_id="c1", cliente_codigo=1, cliente_nombre_comercial="Panadería Norte"),
            Cliente(cliente_id="c2", cliente_codigo=2, cliente_nombre_fiscal="Panadería Sur"),
            Receta(id=1, cliente_id="c1", nombre="Pan antiguo", codigo_receta="1", updated_at=datetime(2025, 1, 1)),
            Receta(id=2, cliente_id="c2", nombre="Pan nuevo", codigo_receta="2", updated_at=datetime(2025, 2, 1)),
            Receta(id=3, cliente_id="c1", nombre="Base", codigo_receta="3", es_base=True),
            Receta(id=4, nombre="Sin cliente", codigo_receta="4"),
        ])

        def line(recipe_id, price, **overrides):
            product = dict(tipo_origen="ireks", ingrediente_id=42, codigo_ingrediente="P42")
            product.update(overrides)
            return RecetaLinea(receta_id=recipe_id, precio_kg_snapshot=price, **product)

        session.add_all([
            line(1, 4.125),
            line(2, 4.125, codigo_ingrediente="REFERENCIA-ANTERIOR", precio_kg_efectivo_snapshot=3.50),
            line(1, 3.75, ingrediente_id=None, codigo_ingrediente=" p42 "),
            line(2, 9, ingrediente_id=99),
            line(2, 8, tipo_origen="std"),
            line(1, 8, tipo_origen="std", ingrediente_id=0, codigo_ingrediente=" p42 "),
            line(1, 8, tipo_origen="std", ingrediente_id=0),
            line(2, 13, tipo_origen="std", ingrediente_id=0, codigo_ingrediente="P99", nombre_mostrado="AZÚCAR GLAS"),
            line(1, 3.25, tipo_origen="std", ingrediente_id=0, codigo_ingrediente="", nombre_mostrado=" Azúcar  glas "),
            line(2, 20, tipo_origen="std", ingrediente_id=0, codigo_ingrediente="", nombre_mostrado="Otro azúcar"),
            line(2, 7, tipo_linea="proceso"),
            line(2, 0),
            line(3, 10),
            line(4, 11),
        ])
        session.commit()

    service = recipe_service.RecipeService()
    assert service.list_customer_ingredient_prices("ireks", 42, "P42", "") == [
        CustomerRecipePrice(4.125, "Panadería Sur", "Pan nuevo"),
        CustomerRecipePrice(3.75, "Panadería Norte", "Pan antiguo"),
    ]
    assert service.list_customer_ingredient_prices("std", 0, "P42", "AZÚCAR GLAS") == [
        CustomerRecipePrice(8, "Panadería Sur", "Pan nuevo"),
        CustomerRecipePrice(8, "Panadería Norte", "Pan antiguo"),
        CustomerRecipePrice(3.25, "Panadería Norte", "Pan antiguo"),
    ]
    assert service.list_customer_ingredient_prices("std", 0, "", " Otro azúcar ") == [
        CustomerRecipePrice(20, "Panadería Sur", "Pan nuevo"),
    ]
    assert service.list_customer_ingredient_prices("ireks", 123, "OTRO", "") == []
    assert service.list_customer_ingredient_prices("std", 0, "", "") == []
    db_engine.dispose()


def test_raw_material_price_history_preserves_legacy_and_replaced_prices(monkeypatch):
    db_engine = create_engine("sqlite://")
    monkeypatch.setattr(recipe_service, "engine", db_engine)
    history_table = MateriaPrimaPrecioCliente.__table__
    SQLModel.metadata.create_all(db_engine, tables=[table for table in SQLModel.metadata.sorted_tables if table != history_table])
    repo = RecipeRepository()

    def material(price):
        return RecetaLinea(
            receta_id=1, tipo_origen="std", nombre_mostrado="Harina integral", precio_kg_snapshot=price,
        )

    with Session(db_engine) as session:
        session.add_all([
            Cliente(cliente_id="c1", cliente_codigo=1, cliente_nombre_comercial="Cliente A"),
            Cliente(cliente_id="c2", cliente_codigo=2, cliente_nombre_comercial="Cliente B"),
            Receta(id=1, cliente_id="c1", nombre="Pan integral", codigo_receta="I"),
            material(1.25),
        ])
        session.commit()

    SQLModel.metadata.create_all(db_engine)
    with Session(db_engine) as session:
        recipe = repo.get(session, 1).receta
        repo.save(session, recipe, [material(1.50)])
        repo.save(session, recipe, [material(1.50)])
        repo.save(session, Receta(cliente_id="c2", nombre="Pan de molde", codigo_receta="M"), [material(1.25)])
        rows = session.exec(select(MateriaPrimaPrecioCliente)).all()
        assert {(row.cliente_id, row.precio_kg) for row in rows} == {("c1", 1.25), ("c1", 1.50), ("c2", 1.25)}
        assert len(rows) == 3

    service = recipe_service.RecipeService()
    assert set(service.list_customer_ingredient_prices("std", 0, "", "Harina integral")) == {
        CustomerRecipePrice(1.25, "Cliente A", "Pan integral"),
        CustomerRecipePrice(1.50, "Cliente A", "Pan integral"),
        CustomerRecipePrice(1.25, "Cliente B", "Pan de molde"),
    }
    assert service.list_customer_ingredient_prices("std", 0, "", "Otra harina") == []
    db_engine.dispose()

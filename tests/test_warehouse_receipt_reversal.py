from datetime import date

import pytest
from sqlmodel import Session, SQLModel, create_engine, select

from app.core import database
from app.models import Albaran, AlbaranItem, AlmacenMovimiento, AlmacenStock, IngredienteIreks, Pedido
from app.services import order_document_import_service, monthly_orders_service, warehouse_receipt_reversal_service
from app.services.warehouse_entry_repair_service import WarehouseEntryRepairService
from app.services.warehouse_receipt_reversal_service import REVERSAL_PREFIX, WarehouseReceiptReversalService


@pytest.fixture
def reversals(monkeypatch):
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(database, "engine", engine)
    monkeypatch.setattr(order_document_import_service, "engine", engine)
    monkeypatch.setattr(monthly_orders_service, "engine", engine)
    monkeypatch.setattr(warehouse_receipt_reversal_service, "TARGETS",
                        (("3228", "2026090147", 1, 7), ("3293", "2026090155", 1, 9)))
    database._ensure_almacen_stock_sync()
    day = date(2026, 1, 5)
    with Session(engine) as session:
        session.add(IngredienteIreks(articulo_id="product", articulo_referencia="REF"))
        for number, document, _, count in warehouse_receipt_reversal_service.TARGETS:
            session.add(Pedido(pedido_id=number, pedido_numero=number, almacen_id="igsa"))
            session.add(Albaran(albaran_id=document, pedido_id=number, almacen_id="igsa", albaran_numero=document, albaran_fecha=day))
            session.add(AlbaranItem(item_id=f"line-{number}", albaran_id=document, pedido_id=number,
                                    articulo_id="product", articulo_codigo="REF", articulo_cantidad=count,
                                    articulo_lote=number, albaran_numero=document, albaran_fecha=day))
            session.add(AlmacenMovimiento(almacen_id="igsa", articulo_id="product", pedido_numero=number,
                                         pedido_albaran_numero=document, cantidad=count, articulo_lote=number,
                                         fecha_pedido=day, albaran_item_id=f"line-{number}"))
        session.add(AlmacenMovimiento(almacen_id="igsa", articulo_id="product", cantidad=-5,
                                     articulo_lote="another-lot", fecha_pedido=day))
        session.commit()
    yield engine, WarehouseReceiptReversalService(engine)
    engine.dispose()


def test_preview_is_read_only_and_reversal_is_traceable_and_idempotent(reversals):
    engine, service = reversals
    plan = service.preview()
    assert plan["envases_a_revertir"] == 16
    assert plan["articulos_con_saldo_final_negativo"] == 1
    assert plan["lotes_con_saldo_final_negativo"] == 0
    assert [(line["saldo_articulo_antes"], line["saldo_articulo_despues"]) for line in plan["movimientos"]] == [(11, -5)] * 2
    with pytest.raises(ValueError, match="vista previa"):
        service.apply("wrong")
    with Session(engine) as session:
        assert len(list(session.exec(select(AlmacenMovimiento)))) == 3
        assert not session.get(AlbaranItem, "line-3228").recepcion_fisica_pendiente
        assert session.get(AlmacenStock, ("igsa", "product")).cantidad_total == 11

    assert service.apply(plan["huella"]) == 2
    assert service.apply(plan["huella"]) == 0
    with Session(engine) as session:
        assert session.get(AlmacenStock, ("igsa", "product")).cantidad_total == -5
        for line in plan["movimientos"]:
            original = session.get(AlmacenMovimiento, line["movimiento_id"])
            reversal = session.exec(select(AlmacenMovimiento).where(
                AlmacenMovimiento.pedido_albaran_numero == f"{REVERSAL_PREFIX}{original.id}",
            )).one()
            assert reversal.cantidad == -original.cantidad
            assert (reversal.articulo_lote, reversal.albaran_item_id) == (original.articulo_lote, original.albaran_item_id)
            assert reversal.fecha_pedido == date.today()
            assert session.get(AlbaranItem, original.albaran_item_id).recepcion_fisica_pendiente
        assert monthly_orders_service.MonthlyOrdersService()._load_received_entries(session, almacen_id="igsa") == []


def test_physical_confirmation_preserves_the_reversal_history(reversals):
    engine, service = reversals
    service.apply(service.preview()["huella"])
    importer = order_document_import_service.OrderDocumentImportService()
    assert importer.confirm_delivery("3228", "2026090147", date.today(), {"line-3228": 6})
    assert not importer.confirm_delivery("3228", "2026090147", date.today(), {})
    assert WarehouseEntryRepairService(engine).audit().duplicate_entry_groups == 0
    with engine.begin() as conn:
        assert WarehouseEntryRepairService._delete_duplicate_entries(conn) == 0
    with Session(engine) as session:
        rows = list(session.exec(select(AlmacenMovimiento).where(AlmacenMovimiento.albaran_item_id == "line-3228").order_by(AlmacenMovimiento.id)))
        assert [m.cantidad for m in rows] == [7, -7, 6]
        assert session.get(AlmacenStock, ("igsa", "product")).cantidad_total == 1
        assert [m.cantidad for m in monthly_orders_service.MonthlyOrdersService()._load_received_entries(session, almacen_id="igsa")] == [6]
    with pytest.raises(ValueError, match="reversión auditada"):
        importer.delete_albaran("3228", "2026090147")


def test_mismatch_blocks_entire_reversal(reversals):
    engine, service = reversals
    fingerprint = service.preview()["huella"]
    with Session(engine) as session:
        movement = session.exec(select(AlmacenMovimiento).where(
            AlmacenMovimiento.albaran_item_id == "line-3293")).one()
        movement.articulo_lote = "incorrect"
        session.commit()
    with pytest.raises(ValueError, match="no coincide"):
        service.apply(fingerprint)
    with Session(engine) as session:
        assert len(list(session.exec(select(AlmacenMovimiento)))) == 3
        assert not session.get(AlbaranItem, "line-3228").recepcion_fisica_pendiente

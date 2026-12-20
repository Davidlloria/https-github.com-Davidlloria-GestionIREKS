"""Read-only order ledger. Never post stock movements during a lookup."""
from sqlmodel import Session, select

from app.core.database import engine
from app.models import (Fabricante, Familia, Subfamilia, Albaran, AlbaranItem, Factura, FacturaItem, IngredienteIreks,
                        Pedido, PedidoItem, PedidoIncidencia, PedidoFaltante,
                        PedidoRecepcionRevision, PedidoIncidenciaImagen)
from app.services.order_document_import_service import OrderDocumentImportService
from app.services.order_query_service import OrderQueryService
from app.services.order_receipt_assignment_service import receipt_fingerprint


def ledger():
    query = OrderQueryService()
    with Session(engine) as db:
        orders = list(db.exec(select(Pedido)))
        allocations = {}
        cancelled = {}
        pending = {}
        for warehouse, order in {o.almacen_id: o for o in orders}.items():
            if not warehouse:
                continue
            rows, _ = query.list_pendientes_acumulados(order.pedido_id)
            pending[warehouse] = [
                dict(origin=row.pedido_id, id=row.articulo_id, qty=row.cantidad_pedida,
                     documented=row.cantidad_recibida, pending=row.cantidad_pendiente)
                for row, _ in rows
            ]
            _, stats, _ = query._build_operational_assignment(
                db, order.pedido_id, receipt_allocations=allocations)
            for (pid, aid), stat in stats.items():
                if stat.get("cancelled"):
                    cancelled.setdefault(pid, {})[aid] = stat["cancelled"]
        reviews = {r.albaran_item_id: r for r in db.exec(select(PedidoRecepcionRevision))}
        receipts = []
        for line in db.exec(select(AlbaranItem)):
            review = reviews.get(line.item_id)
            needs_review = review and (review.estado in {"pendiente", "parcial"}
                                  or receipt_fingerprint(line) != review.huella)
            receipts.append(dict(**line.model_dump(), units=line.cantidad_operativa,
                                 review=bool(needs_review), split={pid: qty for pid, qty in
                                 allocations.get(line.item_id, {}).items() if qty > 0}))
        makers = {m.fabricante_id: m.fabricante_nombre for m in db.exec(select(Fabricante))}
        families = {f.articulo_familia_id: f.articulo_familia_nombre for f in db.exec(select(Familia))}
        subs = {(f.articulo_familia_id, f.articulo_subfamilia_id): f.articulo_subfamilia_nombre
                for f in db.exec(select(Subfamilia))}
        products = {a.articulo_id: dict(name=a.articulo_descripcion, code=a.articulo_referencia,
                                        active=a.articulo_status_en_lista,
                                        mapping_pending=OrderDocumentImportService.article_mapping_pending(a),
                                        maker=makers.get(a.fabricante_id, ""),
                                        family=families.get(a.articulo_familia_id, ""),
                                        sub=subs.get((a.articulo_familia_id,a.articulo_subfamilia_id),""),
                                        weight=a.articulo_envase_peso_total or 0)
                    for a in db.exec(select(IngredienteIreks))}
        shortages = {s.incidencia_id: s.estado for s in db.exec(select(PedidoFaltante))}
        return dict(pending=pending, products=products, cancelled=cancelled, receipts=receipts,
                    lines=list(db.exec(select(PedidoItem))), notes=list(db.exec(select(Albaran))),
                    invoices=list(db.exec(select(Factura))), billed=list(db.exec(select(FacturaItem))),
                    incidents=[dict(incidencia_id=i.incidencia_id, pedido_id=i.pedido_id,
                                    albaran_item_id=i.albaran_item_id, observaciones=i.observaciones,
                                    fecha_incidencia=i.fecha_incidencia, unidades_afectadas=i.unidades_afectadas,
                                    shortage=shortages.get(i.incidencia_id))
                               for i in db.exec(select(PedidoIncidencia))],
                    images=[dict(id=i.imagen_id, incident=i.incidencia_id)
                            for i in db.exec(select(PedidoIncidenciaImagen))],
                    warehouses=query.warehouse_filter_options())

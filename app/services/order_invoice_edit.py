"""Invoice-only edits. Preview and save share the same calculation."""
from decimal import Decimal, ROUND_HALF_UP
from hashlib import sha256
import json

from sqlalchemy import inspect
from sqlmodel import Session, select

from app.models import Albaran, Factura, FacturaItem, IngredienteIreks, Pedido
from app.services.order_document_import_service import OrderDocumentImportService
from app.services.order_invoice_preview import compare


def dec(value):
    return Decimal(str(value))


def money(value):
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def fingerprint(value):
    return sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def invoice_view(engine, fid, change=None):
    service = OrderDocumentImportService()
    with Session(engine, autoflush=False) as db:
        con = db.connection()
        con.exec_driver_sql("BEGIN IMMEDIATE" if change and change.confirm else "BEGIN")
        bill = db.get(Factura, fid)
        if not bill:
            raise ValueError("Factura no encontrada.")
        rows = db.exec(select(FacturaItem).where(FacturaItem.factura_id == fid)
                       .order_by(FacturaItem.item_id)).all()
        snapshot = dict(header=bill.model_dump(), lines=[l.model_dump() for l in rows])
        version = fingerprint(snapshot)
        original = None
        if inspect(con).has_table("facturas_originales_react"):
            original = con.exec_driver_sql(
                "SELECT contenido FROM facturas_originales_react WHERE factura_id=?", (fid,)).scalar()
        previous = snapshot["header"]
        pid = bill.pedido_id
        if change:
            if version != change.version:
                raise ValueError("La factura ha cambiado. Actualiza Pedidos.")
            if bool(change.line) == bool(change.header):
                raise ValueError("Selecciona una línea o la cabecera.")
            if change.header:
                h = change.header
                if db.exec(select(Factura).where(Factura.factura_id != fid,
                        Factura.almacen_id == bill.almacen_id, Factura.factura_numero == h.factura_numero)).first():
                    raise ValueError("Ese número de factura ya existe.")
                if h.albaran_numero != bill.albaran_numero and not db.exec(select(Albaran).where(
                        Albaran.pedido_id == pid, Albaran.albaran_numero == h.albaran_numero)).first():
                    raise ValueError("El albarán debe pertenecer al pedido.")
                for key, value in h.model_dump().items():
                    setattr(bill, key, value)
                for line in rows:
                    line.factura_numero = bill.factura_numero
                    line.factura_fecha = bill.factura_fecha
                    line.albaran_numero = bill.albaran_numero
                order = db.get(Pedido, pid)
                if order and order.pedido_factura_numero == previous["factura_numero"]:
                    order.pedido_factura_numero = bill.factura_numero
            else:
                data = change.line
                line = next((r for r in rows if r.item_id == data.item_id), None)
                if not line:
                    raise ValueError("Línea ajena a la factura.")
                if data.articulo_codigo != line.articulo_codigo:
                    article = service.find_article_by_code(db, data.articulo_codigo, pedido_id=pid)
                    if not article:
                        raise ValueError("Código de artículo desconocido.")
                    line.articulo_id = article.articulo_id
                for key, value in data.model_dump(exclude={"item_id"}).items():
                    setattr(line, key, value)
                line.total_linea = float(money(dec(line.articulo_kilos) * dec(line.precio_unitario)
                                              * (100 - dec(line.dto_pct)) / 100))
        totals = dict(units=Decimal(0), kg=Decimal(0), net=Decimal(0), tax=Decimal(0))
        lines = []
        for row in rows:
            product = db.exec(select(IngredienteIreks).where(
                IngredienteIreks.articulo_id == row.articulo_id)).first()
            price, year = service.tarifa_with_year(db, row.articulo_id, bill.factura_fecha.year,
                                                    product.articulo_envase_peso_total if product else 0)
            rate = float(money(dec(price))) if price else None
            lines.append(dict(**row.model_dump(), rate=rate, year=year,
                              catalog=product.articulo_descripcion if product else ""))
            totals["units"] += dec(row.articulo_cantidad)
            totals["kg"] += dec(row.articulo_kilos)
            totals["net"] += money(dec(row.total_linea))
            totals["tax"] += money(dec(row.total_linea) * dec(row.iva_pct) / 100)
        totals["total"] = totals["net"] + totals["tax"]
        if change:
            bill.total_kilos = float(money(totals["kg"]))
            bill.importe_neto = float(totals["net"])
            bill.total_factura = float(totals["total"])
        note = bill.albaran_numero
        warnings = []
        if not db.exec(select(Albaran).where(Albaran.pedido_id == pid, Albaran.albaran_numero == note)).first():
            warnings.append("Albarán sin vincular")
        else:
            others = db.exec(select(FacturaItem).where(FacturaItem.pedido_id == pid,
                FacturaItem.factura_id != fid, FacturaItem.albaran_numero == note)).all()
            items = [dict(article=r.articulo_id, code=r.articulo_codigo, name=r.articulo_descripcion,
                          lot=(r.articulo_lote or "").strip(), units=r.articulo_cantidad, kg=r.articulo_kilos,
                          expiry=r.articulo_caducidad) for r in [*rows, *others]]
            for r in compare(db, pid, note, items):
                if r["issue"]:
                    warnings.append(f'{r["code"]} · {r["lot"]} · {r["issue"]}')
        result = dict(header=bill.model_dump(), lines=lines, totals={k: float(v) for k,v in totals.items()},
                      original=json.loads(original) if original else snapshot, version=version, warnings=warnings)
        result["token"] = fingerprint(result)
        if change and change.confirm:
            if change.confirm != result["token"]:
                raise ValueError("Los datos han cambiado. Revisa los cálculos.")
            if not original:
                con.exec_driver_sql("CREATE TABLE IF NOT EXISTS facturas_originales_react "
                                    "(factura_id TEXT PRIMARY KEY, contenido TEXT NOT NULL)")
                con.exec_driver_sql("INSERT INTO facturas_originales_react VALUES (?, ?)",
                                    (fid, json.dumps(snapshot, default=str)))
            db.commit()
        return result

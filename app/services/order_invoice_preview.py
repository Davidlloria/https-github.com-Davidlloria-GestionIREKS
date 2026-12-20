from collections import defaultdict
from hashlib import sha256
import json

from sqlmodel import Session, select

from app.models import Albaran, AlbaranItem, IngredienteIreks, Pedido
from app.services.order_document_import_service import OrderDocumentImportService
from app.services.order_document_parser import OrderDocumentParser
from app.services.orders_documents_import_ui_service import OrdersDocumentsImportUiService


def compare(db, pid, number, lines):
    # Compare the whole delivery once, including split lots and shared invoices.
    delivery = db.exec(select(Albaran).where(
        Albaran.pedido_id == pid, Albaran.albaran_numero == number)).one()
    items = db.exec(select(AlbaranItem).where(
        AlbaranItem.albaran_id == delivery.albaran_id).order_by(AlbaranItem.item_id)).all()
    groups = defaultdict(lambda: [[], []])
    for line in lines:
        groups[line["article"], line["lot"].upper()][0].append(line)
    for item in items:
        groups[item.articulo_id or item.articulo_codigo, (item.articulo_lote or "").strip().upper()][1].append(item)
    result = []
    for (aid, lot), (bills, notes) in groups.items():
        article = db.exec(select(IngredienteIreks).where(IngredienteIreks.articulo_id == aid)).first()
        weight = article.articulo_envase_peso_total if article else 0
        units = sum(row.articulo_cantidad for row in notes)
        kg = units * weight if weight and notes else None
        billed = sum(row["units"] for row in bills)
        total = sum(row["kg"] for row in bills)
        issues = []
        if not bills or not notes:
            issues.append("Solo albarán" if notes else "Solo factura")
        else:
            if abs(units - billed) > 0.00001:
                issues.append("Uds.")
            if kg is None or abs(total - kg) > 0.005:
                issues.append("Sin peso" if kg is None else "Kg")
            if {row["expiry"] for row in bills} != {row.articulo_caducidad for row in notes}:
                issues.append("Caducidad")
        result.append(dict(code=bills[0]["code"] if bills else notes[0].articulo_codigo,
                           name=bills[0]["name"] if bills else getattr(article, "articulo_descripcion", ""),
                           lot=lot, units=billed, kg=total, delivered=units, weight=kg,
                           dates=sorted({str(row.articulo_caducidad or "") for row in notes}),
                           issue=" · ".join(issues)))
    return result


def invoice_import(engine, pid, path, confirm, accept):
    service = OrderDocumentImportService()
    try:
        doc = OrdersDocumentsImportUiService().prepare_factura_preview(
            path, parse_pdf=OrderDocumentParser.parse_facturas_pdf, preserve_totals=True)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("No se pudo leer la factura. Revisa el formato.") from exc
    with Session(engine) as db:
        if confirm:
            db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        groups, deliveries = service._facturas_plan(db, pid, doc.header, doc.rows)
        invoices, checks = [], {}
        by_note = defaultdict(list)
        num = OrderDocumentParser.parse_decimal_es
        for number, group in groups.items():
            header = group["header"]
            note = str(header["albaran_numero"]).strip()
            lines = []
            for row in group["rows"]:
                code = str(row.get("articulo_codigo") or "").strip()
                article = service.find_article_by_code(db, code, pedido_id=pid)
                lines.append(dict(code=code, article=article.articulo_id if article else code,
                                  name=row.get("articulo_descripcion") or getattr(article, "articulo_descripcion", ""),
                                  lot=str(row.get("articulo_lote") or "").strip(),
                                  expiry=service.parse_optional_date(row.get("articulo_caducidad")),
                                  units=num(row.get("articulo_cantidad")), kg=num(row.get("articulo_kilos")),
                                  price=num(row.get("precio_unitario")), discount=num(row.get("dto_pct")),
                                  recovered=bool(row.get("_numeric_recovered")),
                                  tariff=bool(row.get("precio_discrepancia")), net=num(row.get("total_linea"))))
            by_note[note].extend(lines)
            invoices.append(dict(number=number, day=service.parse_required_date(header["factura_fecha"], "fecha"),
                                 note=note, existing=group["exists"], lines=lines))
        for note, delivery in deliveries.items():
            checks[note] = compare(db, pid, note, by_note[note]) if delivery["exists"] else None
        order = db.get(Pedido, pid)
        plan = dict(invoices=invoices, checks=checks)
        snapshot = [pid, order.almacen_id, order.pedido_numero, order.pedido_fecha,
                    sha256(path.read_bytes()).hexdigest(), plan]
        token = sha256(json.dumps(snapshot, sort_keys=True, default=str).encode()).hexdigest()
        if not confirm:
            return dict(plan, token=token)
        if confirm != token:
            raise ValueError("Los datos han cambiado. Repite la vista previa.")
        if not accept and (any(rows is None or any(r["issue"] for r in rows) for rows in checks.values())
                           or any(r["tariff"] or r["recovered"] for rows in by_note.values() for r in rows)):
            raise ValueError("Confirma las diferencias o la creación de albaranes.")
        result = service.apply_invoice_plan(db, pid, groups, deliveries)
        db.commit()
        return dict(message=result.message, imported=result.imported)

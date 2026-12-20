from collections import defaultdict
from hashlib import sha256
from decimal import Decimal, ROUND_HALF_UP
from math import isfinite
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


def checked_number(raw, label):
    value = OrderDocumentParser.parse_decimal_es(str(raw), -1)
    if not isfinite(value) or value < 0:
        raise ValueError(f"{label}: valor no válido.")
    return value


def totals(header, lines):
    def rounded(value):
        return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    kg = rounded(sum(Decimal(str(r["kg"])) for r in lines))
    net = sum(rounded(Decimal(str(r["net"]))) for r in lines)
    tax = sum(rounded(Decimal(str(r["net"])) * Decimal(str(r["vat"] or 0)) / 100) for r in lines)
    result = {"tax": float(tax)}
    for key, field, value, tolerance in (
        ("kg", "total_kilos", kg, "0.00"), ("net", "importe_neto", net, "0.02"),
        ("total", "total_factura", net + tax, "0.02"),
    ):
        raw = header.get(field)
        declared = None if raw is None or not str(raw).strip() else checked_number(raw, field)
        delta = rounded(value - Decimal(str(declared))) if declared is not None else None
        result[key] = dict(declared=declared, calculated=float(value),
                           status="missing" if delta is None else "error" if abs(delta) > Decimal(tolerance) else "ok")
        if declared is None:
            header[field] = format(value, ".2f")
    return result


def invoice_import(engine, pid, path, confirm, accept):
    service = OrderDocumentImportService()
    try:
        doc = OrdersDocumentsImportUiService().prepare_factura_preview(
            path, parse_pdf=lambda source: OrderDocumentParser.parse_facturas_pdf(source, preserve_missing=True),
            preserve_totals=True)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("No se pudo leer la factura. Revisa el formato.") from exc
    with Session(engine) as db:
        if confirm:
            db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        groups, deliveries = service._facturas_plan(db, pid, doc.header, doc.rows, defer_net=True)
        invoices, checks = [], {}
        by_note = defaultdict(list)
        num = OrderDocumentParser.parse_decimal_es
        for number, group in groups.items():
            header = group["header"]
            note = str(header["albaran_numero"]).strip()
            lines = []
            day = service.parse_required_date(header["factura_fecha"], "fecha")
            for row in group["rows"]:
                code = str(row.get("articulo_codigo") or "").strip()
                article = service.find_article_by_code(db, code, pedido_id=pid)
                vat = None if row.get("_missing_iva") else checked_number(row.get("iva_pct"), "IVA")
                if vat is not None and vat > 100:
                    raise ValueError(f"IVA fuera de rango para {code}.")
                pack = checked_number(row["articulo_envase"], "Envase") if row.get("articulo_envase") else None
                rate, year = service.tarifa_with_year(db, article.articulo_id, day.year, article.articulo_envase_peso_total
                ) if article else (0, None)
                lines.append(dict(vat=vat, pack=pack or None, rate=rate or None, year=year,
                                  code=code, article=article.articulo_id if article else code,
                                  name=row.get("articulo_descripcion") or getattr(article, "articulo_descripcion", ""),
                                  lot=str(row.get("articulo_lote") or "").strip(),
                                  expiry=service.parse_optional_date(row.get("articulo_caducidad")),
                                  units=num(row.get("articulo_cantidad")), kg=num(row.get("articulo_kilos")),
                                  price=num(row.get("precio_unitario")), discount=num(row.get("dto_pct")),
                                  recovered=bool(row.get("_numeric_recovered")),
                                  tariff=bool(rate and abs(rate - num(row.get("precio_unitario"))) > 0.01000001), net=num(row.get("total_linea"))))
            by_note[note].extend(lines)
            invoices.append(dict(number=number, day=day,
                                 reference=header.get("factura_referencia", ""), totals=totals(header, lines),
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
        states = [i["totals"][key]["status"] for i in invoices if not i["existing"]
                  for key in ("kg", "net", "total")]
        if "error" in states:
            raise ValueError("Los totales declarados no cuadran. Revisa el archivo.")
        if not accept and ("missing" in states or any(rows is None or any(r["issue"] for r in rows) for rows in checks.values())
                           or any(r["tariff"] or r["recovered"] or r["vat"] is None for rows in by_note.values() for r in rows)):
            raise ValueError("Confirma las diferencias o la creación de albaranes.")
        result = service.apply_invoice_plan(db, pid, groups, deliveries, reviewed=True)
        db.commit()
        return dict(message=result.message, imported=result.imported)

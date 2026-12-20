from collections import defaultdict
from hashlib import sha256
import json
from math import isfinite

from sqlmodel import Session, select

from app.models import Albaran, Pedido, PedidoItem
from app.services.order_document_import_service import OrderDocumentImportService
from app.services.order_document_parser import OrderDocumentParser
from app.services.order_query_service import OrderQueryService
from app.services.orders_documents_import_ui_service import OrdersDocumentsImportUiService


def clean(value):
    return str(value if value is not None else "").strip()


def delivery_preview(db: Session, pid: str, source, service: OrderDocumentImportService):
    doc = OrdersDocumentsImportUiService().prepare_albaran_preview(
        source, parse_pdf=OrderDocumentParser.parse_albaran_pdf)
    order = db.get(Pedido, pid)
    if not order:
        raise ValueError("El pedido seleccionado ya no existe.")
    header, rows = doc.header, doc.rows
    number = clean(header.get("albaran_numero"))
    day = service.parse_required_date(header.get("albaran_fecha"), "albaran_fecha")
    service.validate_albaran_dates(order, header, rows)
    if not number or any(clean(r.get("albaran_numero")) != number or
                         service.try_parse_date(r.get("albaran_fecha")) != day for r in rows):
        raise ValueError("Comprueba el número y la fecha. Selecciona un único albarán.")
    previous = db.exec(select(Albaran).where(Albaran.pedido_id == pid,
                                             Albaran.albaran_numero == number)).first()
    numbers = {clean(r.get("pedido_numero")) for r in [header, *rows]} - {"", "0", "0.0"}
    if len(numbers) > 1:
        raise ValueError("El documento contiene varios números de pedido.")
    target = next(iter(numbers), "")
    if target:
        for row in rows:
            row["pedido_numero"] = target
    warnings = []
    if target and order.pedido_numero and not order.pedido_numero.startswith("CAD-") and target != order.pedido_numero:
        warnings.append("El número del documento difiere del pedido seleccionado.")
    reference = service.try_parse_date(header.get("fecha_pedido"))
    if reference and reference != order.pedido_fecha:
        warnings.append("La fecha de pedido del documento no coincide con la del pedido seleccionado.")
    changes = 0
    if previous:
        changes = len(service.plan_albaran_update(db, previous.albaran_id, rows)[1])
        warnings.append(f"Albarán ya registrado. Se actualizarán {changes} líneas sin duplicar el documento.")
    ordered = defaultdict(float)
    for item in db.exec(select(PedidoItem).where(PedidoItem.pedido_id == pid)):
        ordered[item.articulo_id] += item.articulo_cantidad
    _, stats, orders = OrderQueryService()._build_operational_assignment(db, pid)
    delivered = set(db.exec(select(Albaran.pedido_id)))
    others = defaultdict(list)
    if not previous:
        for (key, aid), stat in stats.items():
            left = stat["ordered"] - stat["received"] - stat.get("cancelled", 0)
            if key != pid and key in delivered and orders[key].pedido_fecha <= day and left > 1e-9:
                other = orders[key]
                label = other.pedido_numero or other.pedido_fecha.strftime("%d/%m/%Y")
                others[aid].append(dict(order=label if not label.startswith("CAD-") else "Cadelsa", units=left))
    lines = []
    totals = defaultdict(float)
    for i, row in enumerate(rows, 1):
        code = clean(row.get("articulo_codigo"))
        if not code:
            raise ValueError(f"Línea {i} sin código de artículo.")
        article = service.find_article_by_code(db, code, pedido_id=pid)
        aid = article.articulo_id if article else ""
        weight = float(article.articulo_envase_peso_total or 0) if article else 0
        expiry = service.parse_optional_date(row.get("articulo_caducidad"))
        notes = []
        if not clean(row.get("articulo_lote")):
            notes.append("Falta el lote.")
        if not expiry:
            notes.append("Consumo preferente ausente o ilegible.")
        elif expiry < day:
            notes.append("Consumo preferente anterior al albarán.")
        def amount(field):
            value = clean(row.get(field))
            n = service.parse_float(value, float("nan")) if value else 0
            if not isfinite(n) or n < 0:
                raise ValueError(f"Línea {i} ({code}): cantidad o kilos no válidos.")
            return n
        kg = amount("articulo_kilos")
        units = amount("articulo_cantidad")
        if not units:
            units = kg / weight if weight > 0 and kg else ordered.get(aid, 0)
            notes.append("Envases calculados por peso." if kg and weight > 0 else "Envases tomados del pedido.")
        if units <= 0:
            raise ValueError(f"Línea {i} ({code}): no se pueden calcular los envases.")
        if kg and weight and abs(units * weight - kg) > 0.01:
            notes.append("Los kilos difieren del peso de catálogo por envase.")
        if not kg:
            notes.append("Kilos calculados según catálogo." if weight else "Kilos sin determinar.")
        if not article:
            notes.append("Referencia sin correspondencia. Quedará pendiente de vinculación.")
        elif aid not in ordered:
            notes.append("Artículo reconocido que no figura en este pedido.")
        totals[aid] += units
        lines.append(dict(code=code, article=aid, name=clean(row.get("articulo_descripcion")) or
                          (article.articulo_descripcion if article else "Sin descripción"),
                          kg=kg or units * weight or None, units=units, lot=clean(row.get("articulo_lote")),
                          expiry=expiry, notes=notes, alternatives=others[aid]))
    for line in lines:
        aid = line["article"]
        available = stats.get((pid, aid), {})
        left = max(0, ordered.get(aid, 0) - available.get("received", 0) - available.get("cancelled", 0))
        if aid and not previous and totals[aid] > left + 1e-9:
            line["notes"].append(f"El total del artículo supera las {left:.2f} uds. pendientes del pedido.".replace(".", ",", 1))
        line["state"] = ("unknown" if not aid else "split" if line["alternatives"] else
                         "check" if line["notes"] else "ok")
    result = dict(number=number, day=day, target=target, reference=reference, previous=bool(previous),
                  warnings=warnings, lines=lines)
    snapshot = [pid, order.pedido_numero, order.pedido_fecha, previous.albaran_id if previous else "",
                sha256(source.read_bytes()).hexdigest(), result]
    result["token"] = sha256(json.dumps(snapshot, default=str, sort_keys=True).encode()).hexdigest()
    return result, doc

import base64
import hmac
import secrets
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import RLock

from app.models.entities import Receta, RecetaLinea
from app.services.recipe_service import RecipeService
from app.services.recipe_image_storage_service import (
    resolve_recipe_image_path,
    store_recipe_image,
)
from app.services.recipe_documents_service import (
    RecipeDocumentsService,
    combine_recipe_pdf,
)
from app.services.recipe_document_import_service import RecipeDocumentImportService

lock = RLock()
_preview_secret = secrets.token_bytes(32)


def existing(s, key):
    found = s.get_recipe(key)
    if not found:
        raise ValueError("Fórmula no encontrada")
    return found


def params(r):
    return json.loads(r.parametros_elaboracion_json or "{}") or {}


def safe_process(html):
    from html import escape
    from html.parser import HTMLParser
    import re

    class Format(HTMLParser):
        def __init__(self):
            super().__init__()
            self.parts = []

        def handle_data(self, text):
            self.parts.append(escape(text))

        def handle_starttag(self, tag, attrs):
            if tag not in (
                "p",
                "div",
                "br",
                "strong",
                "b",
                "u",
                "i",
                "em",
                "font",
                "span",
                "ol",
                "ul",
                "li",
            ):
                return
            allowed = []
            for k, v in attrs:
                if k == "size" and v in list("1234567"):
                    allowed.append('size="' + v + '"')
                if k == "style" and v:
                    styles = [
                        x
                        for x in v.split(";")
                        if re.fullmatch(
                            r"\s*font-(size|weight|style)\s*:\s*([0-9.]+(pt|px)?|bold|italic|normal)\s*",
                            x,
                        )
                    ]
                    if styles:
                        allowed.append('style="' + ";".join(styles) + '"')
            self.parts.append(
                "<" + tag + (" " + " ".join(allowed) if allowed else "") + ">"
            )

        def handle_endtag(self, tag):
            if tag in (
                "p",
                "div",
                "strong",
                "b",
                "u",
                "i",
                "em",
                "font",
                "span",
                "ol",
                "ul",
                "li",
            ):
                self.parts.append("</" + tag + ">")

    parser = Format()
    parser.feed(re.sub(r"(?is)<head.*?</head>", "", html))
    return "".join(parser.parts)


def nutrition(s, lines, mass):
    keys = "energia_kj energia_kcal grasas_g saturadas_g hidratos_g azucares_g fibra_g proteinas_g sal_g".split()
    values = dict.fromkeys(keys, 0.0)
    usable = [
        line
        for line in lines
        if line.tipo_linea == "ingrediente" and line.cantidad_base_g > 0
    ]
    if not usable or not mass:
        return {}

    def codes(origin, field):
        return {
            getattr(line, field)
            for line in usable
            if line.tipo_origen == origin and getattr(line, field)
        }

    a, b, lookup = s.nutrition_lookup(
        codes("ireks", "codigo_ingrediente"),
        codes("std", "codigo_ingrediente"),
        {
            line.codigo_ingrediente
            for line in usable
            if line.tipo_origen not in ("ireks", "std")
        },
        codes("ireks", "nombre_mostrado"),
        codes("std", "nombre_mostrado"),
    )
    found = False
    for x in usable:
        index = (
            a
            if x.tipo_origen == "ireks"
            else b
            if x.tipo_origen == "std"
            else {**b, **a}
        )
        data = lookup.get(
            index.get(x.codigo_ingrediente.strip().lower())
            or index.get(x.nombre_mostrado.strip().lower())
        )
        if data:
            found = True
            for k in keys:
                values[k] += float(getattr(data, k, 0) or 0) * x.cantidad_base_g / mass
    return values if found else {}


def automatic(r):
    mode = json.loads(r.escandallo_detalle_json or "{}").get("merma_horneado_modo")
    return mode == "auto" if mode else not r.merma_pct


def final_process(r, lines):
    primary = params(r).get("recipe_primary_process", "Masa final")
    return (
        primary
        if any(x.proceso_nombre == primary for x in lines)
        else next((x.proceso_nombre for x in lines), primary)
    )


def pack(r, lines):
    s = RecipeService()
    processes = {x.proceso_nombre for x in lines}
    return dict(
        rich=safe_process(params(r).get("proceso_rich_html") or ""),
        primary=params(r).get("recipe_primary_process", "Masa final"),
        extras={
            k: v
            for k, v in json.loads(r.escandallo_detalle_json or "{}").items()
            if k.split("::")[-1] in ("costes_fijos", "costes_variables", "otros_costes")
        },
        automatic=automatic(r),
        nutrition=nutrition(s, lines, r.masa_total_g),
        sheets={
            p: [x.model_dump() for x in s.build_process_cost_sheet(lines, p)]
            for p in processes
        },
        loss=s.suggest_baking_loss(lines, final_process(r, lines), r.peso_pieza_g),
        receta=r.model_dump(
            exclude={"parametros_elaboracion_json", "escandallo_detalle_json"}
        ),
        lineas=[x.model_dump() for x in lines],
        order=list(
            dict.fromkeys(
                [
                    *json.loads(params(r).get("recipe_process_order") or "[]"),
                    *(x.proceso_nombre for x in lines),
                ]
            )
        ),
    )


def save_snapshot(s, key, body):
    with lock:
        a = existing(s, key)
        if body.get("stamp") != a.receta.model_dump(mode="json")["updated_at"]:
            raise ValueError(
                "La ficha ha cambiado. Recargue antes de crear una versión."
            )
        s.save_version(a.receta, a.lineas, body.get("comment", ""))
        return True


def process_changes(r, body, source, s):
    data = params(r)
    costs = json.loads(r.escandallo_detalle_json or "{}")
    order = body.get("order", [])
    if not isinstance(order, list) or any(
        not isinstance(n, str) or not n.strip() or len(n) > 120 or "::" in n
        for n in order
    ):
        raise ValueError("Nombre de proceso no válido")
    if len({n.strip().casefold() for n in order}) != len(order):
        raise ValueError("Hay procesos repetidos")
    previous = set(json.loads(data.get("recipe_process_order") or "[]"))
    if source:
        previous.update(x.proceso_nombre for x in existing(s, source.id).lineas)
    primary = data.get("recipe_primary_process", "Masa final")
    if primary not in previous and previous:
        primary = (
            next(iter(json.loads(data.get("recipe_process_order") or "[]")), None)
            or existing(s, source.id).lineas[0].proceso_nombre
        )
    removed = set()
    for op in body.get("operations", []):
        old, new = op["old"], op.get("name")
        if (
            not old
            or "::" in old
            or (new is not None and (not new.strip() or "::" in new))
        ):
            raise ValueError("Proceso incorrecto")
        if old == primary:
            if not new:
                raise ValueError("No se puede eliminar el proceso principal")
            primary = new
        previous.discard(old)
        if new:
            previous.add(new)
        else:
            removed.add(old)
        for obj in (data, costs):
            for k in list(obj):
                if k.startswith(f"proceso::{old}::"):
                    value = obj.pop(k)
                    if new:
                        obj[f"proceso::{new}::" + k.split("::", 2)[2]] = value
    if previous and primary not in order and (order or body.get("operations")):
        raise ValueError("Falta el proceso principal")
    if order and primary not in order:
        primary = order[0]
    if any(
        x.get("proceso_nombre") in removed - set(order)
        or x.get("proceso_origen_nombre") in removed - set(order)
        for x in body["lineas"]
    ):
        raise ValueError("Quedan referencias al proceso eliminado")
    data["recipe_primary_process"] = primary
    r.escandallo_detalle_json = json.dumps(costs, ensure_ascii=False)
    return data


def calculate(s: RecipeService, body, key=None, save=False):
    with lock:
        original = existing(s, key).receta if key else None
        raw = body["receta"]
        if original and original.model_dump(mode="json")["updated_at"] != raw.get(
            "updated_at"
        ):
            raise ValueError("Otra sesión ha modificado la fórmula. Vuelva a cargarla.")
        source = original or (
            existing(s, body["source"]).receta if body.get("source") else None
        )
        values = (
            source.model_dump(exclude={"id", "created_at", "updated_at"})
            if source
            else {}
        )
        for field in "nombre codigo_receta cliente_id es_base receta_base_id peso_pieza_g numero_piezas merma_pct observaciones proceso estado version masa_final_deseada_g".split():
            if field in raw:
                values[field] = raw[field]
        r = Receta.model_validate(dict(values, id=key))
        if original and original.es_base != r.es_base:
            raise ValueError("Utilice Adaptar a cliente para crear una variante")
        if original:
            r.codigo_receta = original.codigo_receta
        elif save:
            prefix = "B" if r.es_base else "C"
            numbers = [
                int(x.codigo_receta[1:])
                for x in s.list_recipes()
                if x.codigo_receta.startswith(prefix)
                and x.codigo_receta[1:].isdecimal()
            ]
            r.codigo_receta = f"{prefix}{max(numbers, default=0) + 1:03d}"
        if save:
            if not r.nombre.strip():
                raise ValueError("Indique el nombre")
            if not r.es_base and not r.cliente_id:
                raise ValueError("Seleccione un cliente")
            if r.cliente_id and not any(
                c.cliente_id == r.cliente_id for c in s.list_customers()
            ):
                raise ValueError("Cliente inexistente")
            if r.receta_base_id and (
                r.es_base
                or key == r.receta_base_id
                or not existing(s, r.receta_base_id).receta.es_base
            ):
                raise ValueError("Vínculo de base incorrecto")
            if (
                key
                and not r.es_base
                and any(x.receta_base_id == key for x in s.list_recipes())
            ):
                raise ValueError("Esta base tiene adaptaciones")
        if not key and source:
            if body.get("sourceStamp") != source.model_dump(mode="json")["updated_at"]:
                raise ValueError("La fórmula original ha cambiado. Vuelva a cargarla.")
            r.estado = "borrador"
            r.version = "1.0"
        if not source and body.get("documentSource"):
            ref = body["documentSource"]
            draft = library_page(s, ref["id"], int(ref["page"]), render=False)
            r.parametros_elaboracion_json = json.dumps(
                dict(
                    document_source_id=draft.document_id,
                    document_source_path=draft.relative_path,
                    document_source_page=str(draft.page_number),
                    recipe_primary_process=draft.primary_process,
                )
            )
        data = process_changes(r, body, source, s)
        if source and source.proceso != r.proceso:
            data.pop("__proceso_rich_html", None)
            data.pop("proceso_rich_html", None)
        if body.get("rich") and body["rich"] != safe_process(
            data.get("proceso_rich_html") or ""
        ):
            data["proceso_rich_html"] = safe_process(body["rich"])
        data["recipe_process_order"] = json.dumps(
            body.get("order", []), ensure_ascii=False
        )
        r.parametros_elaboracion_json = json.dumps(data, ensure_ascii=False)
        lines = [
            RecetaLinea.model_validate(dict(x, id=None, receta_id=key or 0, orden=i))
            for i, x in enumerate(body["lineas"], 1)
        ]
        if any(x.cantidad_base_g < 0 or x.precio_kg_snapshot < 0 for x in lines):
            raise ValueError("Valores negativos")
        if body.get("mode"):
            from app.services.recipe_scaling_service import RecipeScalingService

            scaled = RecipeScalingService().scale(
                r,
                lines,
                body["mode"],
                float(body["target"]),
                keep_decimals=body.get("keepDecimals") is True,
            )
            r, lines = scaled.receta, scaled.lineas
        data = json.loads(r.escandallo_detalle_json or "{}")
        auto = body.get("automatic", automatic(r))
        data["merma_horneado_modo"] = "auto" if auto else "manual"
        r.escandallo_detalle_json = json.dumps(data)
        lines = s.sync_line_categories(lines)
        if auto:
            r.merma_pct = (
                s.suggest_baking_loss(lines, final_process(r, lines), r.peso_pieza_g)
                or 0
            )
        if not 0 <= r.merma_pct < 100 or r.peso_pieza_g < 0 or r.numero_piezas < 0:
            raise ValueError("Revise peso, piezas y merma")
        result = s.calculate(r, lines)
        if save:
            if any(not x.nombre_mostrado.strip() for x in lines):
                raise ValueError("Revise los ingredientes")
            for issue in result.issues:
                if issue.level.lower() == "error":
                    raise ValueError(issue.message)
            result = s.save_recipe(result.receta, result.lineas)
        return pack(result.receta, result.lineas)


def remove(s, key):
    with lock:
        existing(s, key)
        if any(x.receta_base_id == key for x in s.list_recipes()):
            raise ValueError("No se puede borrar una base con adaptaciones")
        return s.delete_recipe(key)


def gallery(s, key, body=None):
    with lock:
        a = existing(s, key)
        data = params(a.receta)
        images = data.get("images_gallery", data.get("__images_gallery_json", []))
        if isinstance(images, str):
            images = json.loads(images or "[]")
        if body:
            if body["stamp"] != a.receta.model_dump(mode="json")["updated_at"]:
                raise ValueError("Actualice la ficha")
            i = int(body.get("index", -1))
            if "removeIndices" in body:
                indices = body["removeIndices"]
                if (
                    not isinstance(indices, list)
                    or not indices
                    or any(
                        type(j) is not int or not 0 <= j < len(images) for j in indices
                    )
                    or len(set(indices)) != len(indices)
                ):
                    raise ValueError("Selección de imágenes no válida")
                images = [row for j, row in enumerate(images) if j not in indices]
            elif body.get("content"):
                from PIL import Image

                with TemporaryDirectory() as folder:
                    f = Path(folder) / "foto.png"
                    raw = base64.b64decode(body["content"], validate=True)
                    if len(raw) > 10485760:
                        raise ValueError("Máximo 10 MB")
                    f.write_bytes(raw)
                    with Image.open(f) as image:
                        if image.width * image.height > 24000000:
                            raise ValueError("Imagen demasiado grande")
                        image.load()
                        image.convert("RGBA").save(f)
                    path = store_recipe_image(f)
                if i < 0:
                    images.append(dict(path=path, is_main=not images))
                else:
                    images[i]["path"] = path
            elif body.get("remove"):
                images.pop(i)
            else:
                for j, row in enumerate(images):
                    row["is_main"] = i == j
            if images and not any(x["is_main"] for x in images):
                images[0]["is_main"] = True
            for j, row in enumerate(images):
                row["order"] = j
            data["images_gallery"] = images
            a.receta.parametros_elaboracion_json = json.dumps(data)
            from app.services import recipe_service
            from sqlmodel import Session
            from datetime import datetime, UTC

            with Session(recipe_service.engine) as db:
                r = db.get(Receta, key)
                if not r or r.model_dump(mode="json")["updated_at"] != body["stamp"]:
                    raise ValueError("Actualice la ficha")
                r.parametros_elaboracion_json = a.receta.parametros_elaboracion_json
                r.updated_at = datetime.now(UTC)
                db.commit()
            return True
        out = []
        for row in images:
            path = resolve_recipe_image_path(row["path"])
            valid = path.is_file() and path.suffix.lower() in (
                ".png",
                ".jpg",
                ".jpeg",
                ".bmp",
                ".webp",
            )
            out.append(
                dict(
                    main=row.get("is_main"),
                    image=base64.b64encode(path.read_bytes()).decode() if valid else "",
                )
            )
        return out


def documents(s, key, body=None):
    a = existing(s, key)
    docs = RecipeDocumentsService().list_documents(a.lineas)
    if body is None:
        return [
            dict(
                name=d.name,
                product=d.product,
                status=d.status,
                id=d.document_id,
                available=bool(d.path),
            )
            for d in docs
        ]
    from app.services import PdfService
    from app.services.recipe_mail_service import RecipeMailService

    selected = body["ids"]
    if not isinstance(selected, list) or any(
        not isinstance(item, str) for item in selected
    ):
        raise ValueError("Selección de fichas incorrecta")
    if selected and (
        any(not d.path for d in docs)
        or not set(selected).issubset({d.document_id for d in docs if d.path})
    ):
        raise ValueError(
            "Revisa las fichas no disponibles o genera la receta sin fichas."
        )
    settings = {
        k: body.get(k)
        for k in (
            "layout",
            "photo",
            "ids",
            "cost",
            "percent",
            "images",
            "nutrition",
            "dreidoppel",
        )
    }
    context = json.dumps(
        [key, a.receta.model_dump(mode="json")["updated_at"], settings], sort_keys=True
    ).encode()

    def signature(content):
        return hmac.new(
            _preview_secret, context + b"\0" + content, "sha256"
        ).hexdigest()

    if "reviewed" in body:
        reviewed = body["reviewed"]
        if not body.get("mail") or not isinstance(reviewed, dict):
            raise ValueError("Falta el PDF revisado")
        pdf = base64.b64decode(reviewed["data"], validate=True)
        if not hmac.compare_digest(signature(pdf), str(reviewed["signature"])):
            raise ValueError(
                "Ha cambiado la fórmula o el PDF. Actualiza la vista previa."
            )
    else:
        meta = params(a.receta)
        gallery_rows = meta.get("images_gallery", meta.get("__images_gallery_json", []))
        if isinstance(gallery_rows, str):
            gallery_rows = json.loads(gallery_rows or "[]")
        with TemporaryDirectory() as folder:
            f = Path(folder) / "formula.pdf"
            PdfService().export_recipe_to_pdf(
                key,
                f,
                layout_mode=body["layout"],
                include_escandallo=body["cost"],
                include_nutrition=body["nutrition"],
                include_baker_percentage=body["percent"],
                include_images=body["images"],
                selected_image_path=next(
                    (
                        row["path"]
                        for i, row in enumerate(gallery_rows)
                        if i == body.get("photo")
                    ),
                    "",
                ),
                include_dreidoppel=body.get("dreidoppel", False),
            )
            paths = [d.path for d in docs if d.path and d.document_id in body["ids"]]
            pdf = combine_recipe_pdf(f, paths) if paths else f.read_bytes()
    if body.get("preview") and not body.get("mail"):
        return dict(data=base64.b64encode(pdf).decode(), signature=signature(pdf))
    if body.get("mail"):
        RecipeMailService().open_draft(
            pdf_content=pdf,
            recipe_name=a.receta.nombre,
            recipients=body["mail"].split(";"),
            subject=a.receta.nombre,
            body=body.get("message", ""),
        )
    return base64.b64encode(pdf).decode()


def library(s, q, doc, page):
    service = RecipeDocumentImportService(ingredient_search=s.search_ingredients)
    hits = service.search(q) if q.strip() else service.browse_documents()
    if not doc:
        return [
            dict(
                id=h.document_id,
                name=h.name,
                page=h.page_number,
                folder=Path(h.relative_path).parent.as_posix(),
                fragment=h.fragment,
            )
            for h in hits
        ]
    for hit in hits:
        if hit.document_id == doc:
            return service.build_draft(hit, page_number=page)
    raise ValueError("Documento no encontrado")


def refresh_library(s):
    try:
        return RecipeDocumentImportService(
            ingredient_search=s.search_ingredients
        ).refresh_documents()
    except RuntimeError as exc:
        raise ValueError(str(exc)) from exc


def library_page(s, doc, page, render=True):
    import fitz

    service = RecipeDocumentImportService(ingredient_search=s.search_ingredients)
    hit = next((h for h in service.browse_documents() if h.document_id == doc), None)
    if not hit:
        raise ValueError("Documento no encontrado en TÉCNICO/RECETAS")
    try:
        with fitz.open(service.resolve_document(doc)) as pdf:
            if not 1 <= page <= len(pdf):
                raise ValueError("Página fuera del documento")
            draft = service.build_draft(hit, page_number=page)
            if not render:
                return draft
            sheet = pdf[page - 1]
            width, height = sheet.rect.width, sheet.rect.height
            scale = 1600 / max(width, height)
            image = sheet.get_pixmap(matrix=fitz.Matrix(scale, scale)).tobytes("png")
            marks = []
            for line in draft.lines:
                matches = sheet.search_for(line.source_name)
                if not matches:
                    marks.append(None)
                    continue
                box = matches[0] * sheet.rotation_matrix
                marks.append(
                    [
                        box.x0 / width,
                        box.y0 / height,
                        box.width / width,
                        box.height / height,
                    ]
                )
            return dict(
                draft=draft,
                image=base64.b64encode(image).decode(),
                pages=len(pdf),
                marks=marks,
            )
    except RuntimeError as exc:
        raise ValueError("No se pudo leer el PDF") from exc

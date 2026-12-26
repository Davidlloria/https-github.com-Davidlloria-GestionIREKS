from datetime import date

from fastapi import APIRouter, HTTPException
from app.services import recipe_workspace as w
from app.services.recipe_service import RecipeService

router = APIRouter(prefix="/workspace")


def run(fn, *args):
    try:
        return fn(RecipeService(), *args)
    except (ValueError, KeyError, TypeError, IndexError, OSError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/record/{key}")
def record(key: int):
    a = run(w.existing, key)
    return w.pack(a.receta, a.lineas)


@router.post("/record")
def create(body: dict):
    return run(w.calculate, body, None, True)


@router.put("/record/{key}")
def update(key: int, body: dict):
    return run(w.calculate, body, key, True)


@router.delete("/record/{key}")
def remove(key: int):
    return run(w.remove, key)


@router.put("/version/{key}")
def version(key: int, body: dict):
    return run(w.save_snapshot, key, body)


@router.post("/calculate")
def preview(body: dict):
    return run(w.calculate, body, body["receta"].get("id"))


@router.get("/ingredients")
def ingredients(q: str = ""):
    return RecipeService().search_ingredients(q)


@router.get("/prices")
def prices(origin: str, code: str, name: str, ingredient: int | None = None):
    s = RecipeService()
    return dict(
        catalog=s.list_catalog_ingredient_prices(code, name),
        clients=s.list_customer_ingredient_prices(origin, ingredient, code, name),
    )


@router.get("/promotions")
def promotions(customer: str):
    return RecipeService().list_customer_promotions(customer)


@router.put("/promotions")
def promotion(body: dict):
    for k in ("fecha_desde", "fecha_hasta"):
        body[k] = date.fromisoformat(body[k]) if body.get(k) else None
    return run(lambda s: s.save_customer_promotion(**body))


@router.delete("/promotions/{key}")
def delete_promotion(key: int):
    return RecipeService().delete_customer_promotion(key)


@router.get("/gallery/{key}")
def gallery(key: int):
    return run(w.gallery, key)


@router.put("/gallery/{key}")
def edit_gallery(key: int, body: dict):
    return run(w.gallery, key, body)


@router.get("/docs/{key}")
def documents(key: int):
    return run(w.documents, key)


@router.put("/pdf/{key}")
def pdf(key: int, body: dict):
    return run(w.documents, key, body)


@router.post("/library/refresh")
def refresh_library():
    return run(w.refresh_library)


@router.get("/library/page")
def library_page(doc: str, page: int = 1):
    return run(w.library_page, doc, page)


@router.get("/library")
def library(q: str = "", doc: str = "", page: int = 1):
    return run(w.library, q, doc, page)


@router.put("/process/{key}")
def generate(key: int):
    from app.services.openai_process_service import OpenAIProcessService

    a = run(w.existing, key)
    prompt = (
        "Redacta en español el proceso de elaboración profesional para "
        + a.receta.nombre
        + "\n"
    )
    prompt += "\n".join(
        f"{x.proceso_nombre}: {x.nombre_mostrado} {x.cantidad_base_g} g"
        for x in a.lineas
    )
    result = OpenAIProcessService().generate_process(prompt)
    if not result.ok:
        raise HTTPException(422, result.message)
    return result.text

from __future__ import annotations

from datetime import datetime
from pathlib import Path

import pytest
from sqlmodel import SQLModel, Session, create_engine

pytest.importorskip("fastapi")

from fastapi.testclient import TestClient  # noqa: E402

import app.services.recipe_service as recipe_service_module  # noqa: E402
from app.api.main import create_app  # noqa: E402
from app.models import Receta, RecetaLinea  # noqa: E402


@pytest.fixture()
def api_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    engine = create_engine(
        f"sqlite:///{tmp_path / 'recipes-api.db'}",
        connect_args={"check_same_thread": False},
    )
    SQLModel.metadata.create_all(engine)
    monkeypatch.setattr(recipe_service_module, "engine", engine)
    return TestClient(create_app())


def test_recipes_list_supports_data_and_query_filters(api_client: TestClient) -> None:
    with Session(recipe_service_module.engine) as session:
        session.add(
            Receta(
                id=1,
                cliente_id="customer-1",
                nombre="Receta Dulce",
                codigo_receta="R-001",
                version="1.0",
                es_base=False,
                estado="borrador",
                observaciones="Primera receta",
                proceso="mezcla",
                masa_final_deseada_g=1000.0,
                peso_pieza_g=250.0,
                numero_piezas=4,
                created_at=datetime(2026, 1, 1, 10, 0, 0),
                updated_at=datetime(2026, 1, 1, 10, 0, 0),
            )
        )
        session.add(
            RecetaLinea(
                id=11,
                receta_id=1,
                orden=1,
                ingrediente_id=100,
                nombre_mostrado="Harina fuerza",
                codigo_ingrediente="HAR-001",
                cantidad_base_g=500.0,
                cantidad_calculada_g=500.0,
                notas="Primera línea",
            )
        )
        session.add(
            RecetaLinea(
                id=12,
                receta_id=1,
                orden=2,
                ingrediente_id=101,
                nombre_mostrado="Agua",
                codigo_ingrediente="LIQ-001",
                tipo_origen="std",
                cantidad_base_g=300.0,
                cantidad_calculada_g=300.0,
            )
        )
        session.add(
            Receta(
                id=2,
                cliente_id="customer-2",
                nombre="Receta Base",
                codigo_receta="R-002",
                version="2.0",
                es_base=True,
                estado="publicada",
                observaciones="Receta base",
                proceso="amasado",
                masa_final_deseada_g=500.0,
                peso_pieza_g=125.0,
                numero_piezas=2,
                created_at=datetime(2026, 1, 2, 10, 0, 0),
                updated_at=datetime(2026, 1, 2, 10, 0, 0),
            )
        )
        session.commit()

    listed = api_client.get("/recipes")
    assert listed.status_code == 200
    assert listed.json()["total"] == 2
    assert [row["id"] for row in listed.json()["items"]] == [2, 1]

    filtered = api_client.get("/recipes", params={"q": "Dulce"})
    assert filtered.status_code == 200
    assert [row["id"] for row in filtered.json()["items"]] == [1]

    by_customer = api_client.get("/recipes", params={"cliente_id": "customer-2"})
    assert by_customer.status_code == 200
    assert [row["id"] for row in by_customer.json()["items"]] == [2]

    by_base = api_client.get("/recipes", params={"es_base": True})
    assert by_base.status_code == 200
    assert [row["id"] for row in by_base.json()["items"]] == [2]

    detail = api_client.get("/recipes/1")
    assert detail.status_code == 200
    assert detail.json()["id"] == 1
    assert detail.json()["nombre"] == "Receta Dulce"
    assert detail.json()["estado"] == "borrador"
    assert "lineas" not in detail.json()

    items = api_client.get("/recipes/1/items")
    assert items.status_code == 200
    assert items.json()["total"] == 2
    assert [row["id"] for row in items.json()["items"]] == [11, 12]
    assert items.json()["items"][0]["nombre_mostrado"] == "Harina fuerza"
    assert items.json()["items"][0]["cantidad_base_g"] == 500.0


def test_recipes_list_empty_and_detail_not_found(api_client: TestClient) -> None:
    listed = api_client.get("/recipes")
    assert listed.status_code == 200
    assert listed.json()["items"] == []
    assert listed.json()["total"] == 0
    assert listed.json()["limit"] == 1000
    assert listed.json()["offset"] == 0

    missing = api_client.get("/recipes/999")
    assert missing.status_code == 404

    missing_items = api_client.get("/recipes/999/items")
    assert missing_items.status_code == 404


def test_formula_workspace(api_client, monkeypatch, tmp_path):
    from app.models.entities import Cliente
    import app.services.customer_product_promotion_service as promos

    monkeypatch.setattr(promos, "engine", recipe_service_module.engine)
    with Session(recipe_service_module.engine) as db:
        db.add(Cliente(cliente_id="abc", cliente_nombre_comercial="Demo"))
        db.commit()
    url = "/recipes/workspace/record"
    draft = {
        "receta": {"codigo_receta": "A", "nombre": "Base", "es_base": True},
        "lineas": [
            {"nombre_mostrado": "Harina", "cantidad_base_g": 1000, "es_harina": True}
        ],
    }
    response = api_client.post(url, json=draft)
    assert response.is_success, response.text
    assert api_client.get("/recipes").json()["items"][0]["cliente_id"] == ""
    assert api_client.get("/recipes/1").json()["cliente_id"] == ""
    base = response.json()
    assert base["receta"]["codigo_receta"] == "B001"
    assert api_client.get(url + "/1").json() == base
    assert api_client.put(url + "/1", json=base).is_success
    assert api_client.put(url + "/1", json=base).status_code == 422
    draft["receta"].update(
        es_base=False, cliente_id="abc", receta_base_id=1, codigo_receta="B"
    )
    draft["lineas"][0]["cantidad_base_g"] = 2000
    response = api_client.post(url, json=draft)
    assert response.is_success, response.text
    assert api_client.get(url + "/1").json()["lineas"][0]["cantidad_base_g"] == 1000
    assert response.json()["receta"]["codigo_receta"] == "C001"
    assert api_client.delete(url + "/1").status_code == 422
    assert (
        api_client.put(
            "/recipes/workspace/version/2", json={"stamp": "old"}
        ).status_code
        == 422
    )
    assert api_client.put(
        "/recipes/workspace/version/2",
        json={"stamp": response.json()["receta"]["updated_at"]},
    ).is_success
    import base64
    import io
    from PIL import Image
    from app.services import recipe_image_storage_service as storage, pdf_service
    from app.services.recipe_mail_service import RecipeMailService
    from app.services.openai_process_service import OpenAIProcessService
    from types import SimpleNamespace

    monkeypatch.setattr(storage, "DATA_DIR", tmp_path)
    monkeypatch.setattr(pdf_service, "engine", recipe_service_module.engine)
    monkeypatch.setattr(
        OpenAIProcessService,
        "generate_process",
        lambda self, prompt: SimpleNamespace(ok=True, text="Amasar"),
    )
    drafts = []
    monkeypatch.setattr(
        RecipeMailService, "open_draft", lambda self, **kw: drafts.append(kw)
    )
    root = "/recipes/workspace/"
    assert api_client.put(root + "process/2", json={}).json() == "Amasar"
    data = api_client.get(url + "/2").json()
    scaled = api_client.post(
        root + "calculate", json={**data, "mode": "dough", "target": 3000}
    )
    assert scaled.is_success, scaled.text
    assert scaled.json()["lineas"][0]["cantidad_base_g"] == 3000
    for decimals, expected in [(True, 123.56), (False, 124)]:
        result = api_client.post(
            root + "calculate",
            json={**data, "mode": "dough", "target": 123.56, "keepDecimals": decimals},
        )
        assert result.json()["lineas"][0]["cantidad_base_g"] == expected
    assert api_client.get(url + "/2").json()["lineas"] == data["lineas"]
    buf = io.BytesIO()
    Image.new("RGB", (15, 15)).save(buf, format="PNG")
    image = {
        "index": -1,
        "content": base64.b64encode(buf.getvalue()).decode(),
        "stamp": data["receta"]["updated_at"],
    }
    response = api_client.put(root + "gallery/2", json=image)
    assert response.is_success, response.text
    assert api_client.get(root + "gallery/2").json()[0]["main"]
    assert api_client.put(root + "gallery/2", json=image).status_code == 422
    options = dict(
        layout="minimal",
        cost=False,
        percent=True,
        images=False,
        nutrition=False,
        ids=[],
        mail="demo@example.invalid",
    )
    result = api_client.put(root + "pdf/2", json=options)
    assert result.is_success, result.text
    assert drafts[0]["pdf_content"].startswith(b"%PDF")
    path = root + "pdf/2"
    assert api_client.put(path, json={**options, "ids": ["ajena"]}).status_code == 422
    preview = api_client.put(path, json={**options, "mail": "", "preview": True}).json()
    assert len(drafts) == 1
    assert (
        api_client.put(
            path, json={**options, "reviewed": {**preview, "data": "AAAA"}}
        ).status_code
        == 422
    )
    assert api_client.put(path, json={**options, "reviewed": preview}).is_success
    assert drafts[1]["pdf_content"] == base64.b64decode(preview["data"])
    gallery = root + "gallery/2"
    stamp = api_client.get(url + "/2").json()["receta"]["updated_at"]
    assert api_client.put(gallery, json={**image, "stamp": stamp}).is_success
    assert (
        api_client.put(path, json={**options, "reviewed": preview}).status_code == 422
    )
    assert (
        api_client.put(
            gallery, json={"stamp": stamp, "removeIndices": [0, 1]}
        ).status_code
        == 422
    )
    stamp = api_client.get(url + "/2").json()["receta"]["updated_at"]
    assert (
        api_client.put(
            gallery, json={"stamp": stamp, "removeIndices": [0, 2]}
        ).status_code
        == 422
    )
    assert len(api_client.get(gallery).json()) == 2
    assert api_client.put(
        gallery, json={"stamp": stamp, "removeIndices": [0, 1]}
    ).is_success
    assert api_client.get(gallery).json() == []
    assert api_client.delete(url + "/2").is_success
    assert api_client.delete(url + "/1").is_success


def test_process_format():
    from app.services.recipe_workspace import safe_process

    assert safe_process('<b onclick="alert()">Pan</b><img src="demo">') == "<b>Pan</b>"


def test_formula_process_metadata(api_client):
    import json

    with Session(recipe_service_module.engine) as db:
        db.add(
            Receta(
                nombre="Pan",
                codigo_receta="B001",
                es_base=True,
                estado="publicada",
                parametros_elaboracion_json=json.dumps(
                    {
                        "recipe_primary_process": "Masa",
                        "recipe_process_order": json.dumps(["Masa", "Crema"]),
                        "proceso::Masa::tiempo": "20",
                    }
                ),
                escandallo_detalle_json=json.dumps(
                    {
                        "proceso::Masa::costes_fijos": "12",
                        "proceso::Crema::otros_costes": "1",
                    }
                ),
            )
        )
        db.commit()
    url = "/recipes/workspace/record"
    d = api_client.get(url + "/1").json()
    d.update(order=["Crema"], operations=[{"old": "Masa"}])
    assert api_client.put(url + "/1", json=d).status_code == 422
    d.update(order=["Mix", "mix"], operations=[{"old": "Masa", "name": "Mix"}])
    assert api_client.put(url + "/1", json=d).status_code == 422
    d.update(
        order=["Mix"], operations=[{"old": "Masa", "name": "Mix"}, {"old": "Crema"}]
    )
    d["lineas"] = [
        dict(
            nombre_mostrado="Harina",
            es_harina=True,
            cantidad_base_g=1000,
            proceso_nombre="Mix",
        )
    ]
    result = api_client.put(url + "/1", json=d).json()
    assert result["primary"] == "Mix"
    assert result["extras"] == {"proceso::Mix::costes_fijos": "12"}
    with Session(recipe_service_module.engine) as db:
        assert (
            json.loads(db.get(Receta, 1).parametros_elaboracion_json)[
                "proceso::Mix::tiempo"
            ]
            == "20"
        )
    result.update(source=1, sourceStamp=result["receta"]["updated_at"])
    copy = api_client.post(url, json=result).json()
    assert copy["receta"]["estado"] == "borrador"
    assert copy["receta"]["codigo_receta"] == "B002"


def test_formula_library(api_client, tmp_path, monkeypatch):
    import fitz
    from app.services import recipe_workspace as w
    from app.services.document_library_service import DocumentLibraryService
    from app.services.document_content_index_service import DocumentContentIndexService

    root = tmp_path / "docs"
    folder = root / "TECNICO" / "RECETAS" / "Pan"
    folder.mkdir(parents=True)
    with fitz.open() as pdf:
        pdf.new_page().insert_text((72, 72), "Portada")
        pdf.new_page().insert_text(
            (72, 72), "Pan especialcenteno\nMasa\nHarina\n1,000 kg\nAgua\n0,600 kg"
        )
        pdf.save(folder / "pan.pdf")
    lib = DocumentLibraryService(root, tmp_path / "index.sqlite")
    service = w.RecipeDocumentImportService(
        library_service=lib,
        content_service=DocumentContentIndexService(lib),
        ingredient_search=lambda q: [],
    )
    monkeypatch.setattr(w, "RecipeDocumentImportService", lambda **kw: service)
    path = "/recipes/workspace/library"
    assert api_client.post(path + "/refresh", json={}).is_success
    hit = api_client.get(path, params={"q": "especialcenteno"}).json()[0]
    assert hit["page"] == 2 and hit["folder"].endswith("/Pan")
    ref = dict(doc=hit["id"], page=2)
    result = api_client.get(path + "/page", params=ref).json()
    assert result["pages"] == 2 and result["image"].startswith("iVBOR")
    assert result["draft"]["lines"] and result["marks"][0]
    for bad in [dict(doc="../otro.pdf"), dict(doc=hit["id"], page=3)]:
        assert api_client.get(path + "/page", params=bad).status_code == 422
    assert not api_client.get("/recipes").json()["items"]
    body = dict(
        documentSource=dict(id=hit["id"], page=2),
        receta=dict(nombre="Pan", codigo_receta="", es_base=True),
        lineas=[
            dict(
                nombre_mostrado="Harina",
                cantidad_base_g=1000,
                es_harina=True,
                notas="Fría",
            )
        ],
    )
    saved = api_client.post("/recipes/workspace/record", json=body)
    assert saved.is_success, saved.text
    record = w.existing(
        recipe_service_module.RecipeService(), saved.json()["receta"]["id"]
    )
    assert w.params(record.receta)["document_source_page"] == "2"
    assert record.lineas[0].notas == "Fría"

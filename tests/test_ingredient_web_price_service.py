import io
import json

from app.services import ingredient_web_price_service as module


def test_web_price_search_keeps_only_sourced_offers_and_calculates_price_per_kg(monkeypatch):
    monkeypatch.setattr(module.OpenAISettingsService, "load", lambda self: {"api_key": "test-key"})
    offer = {
        "supplier": "Proveedor",
        "format": "Saco 500 g",
        "price_eur": 3.25,
        "weight_kg": 0.5,
        "vat": "Incluido",
        "canary_shipping": None,
        "url": "https://ejemplo.es/saco",
    }
    missing_weight = {**offer, "weight_kg": None, "url": "https://ejemplo.es/bolsa"}
    unknown_source = {**offer, "url": "https://otra.es/oferta"}
    invalid_source = {**offer, "url": "file:///test"}
    zero_price = {**offer, "price_eur": 0}

    def fetch(request, timeout):
        payload = json.loads(request.data)
        assert json.loads(payload["input"]) == {"producto": "Harina", "formato": "Saco"}
        assert payload["tools"][0]["type"] == "web_search"
        assert payload["tool_choice"] == "required"
        assert payload["include"] == ["web_search_call.action.sources"]
        assert payload["store"] is False
        return io.BytesIO(json.dumps({
            "status": "completed",
            "output": [
                {"type": "web_search_call", "action": {"sources": [{"url": offer["url"]}, {"url": invalid_source["url"]}]}},
                {"type": "message", "content": [{
                    "type": "output_text",
                    "text": json.dumps({"offers": [offer, offer, missing_weight, unknown_source, invalid_source, zero_price]}),
                    "annotations": [{"type": "url_citation", "url": missing_weight["url"]}],
                }]},
            ],
        }).encode())

    monkeypatch.setattr(module, "urlopen", fetch)
    result = module.IngredientWebPriceService().search("Harina", "Saco")
    assert not result.error
    assert [(offer.url, offer.price_per_kg) for offer in result.offers] == [
        ("https://ejemplo.es/saco", 6.5),
        ("https://ejemplo.es/bolsa", None),
    ]


def test_web_price_search_reports_a_missing_key(monkeypatch):
    monkeypatch.setattr(module.OpenAISettingsService, "load", lambda self: {})
    result = module.IngredientWebPriceService().search("Harina", "")
    assert "Configura una clave" in result.error
    assert not result.offers

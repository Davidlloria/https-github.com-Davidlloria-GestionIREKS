import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import pytest


@pytest.fixture(autouse=True)
def authenticated_domain_client(request, monkeypatch):
    """Run existing domain tests as admin. Access tests use the real login flow."""
    domains = {
        "agenda", "central_orders", "courses", "customers_contacts", "customers_listings",
        "dashboard", "distributors", "ingredients", "path_validation", "query_validation",
        "readonly_domains", "recipes", "sales_annual_summary", "settings", "technicians",
        "users", "work", "write_import_domains",
    }
    if request.path.stem not in {f"test_api_{domain}" for domain in domains}:
        return
    from app.api.routers import access
    client = request.module.TestClient

    def domain_client(app, *args, **kwargs):
        monkeypatch.setitem(app.dependency_overrides, access.principal, lambda: {"id": -1, "rights": [15]*8})
        return client(app, *args, **kwargs)

    monkeypatch.setattr(request.module, "TestClient", domain_client)

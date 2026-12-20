from fastapi.testclient import TestClient

from app.api.main import create_app
from app.api.routers import users


def test_user_directory(tmp_path, monkeypatch):
    path = tmp_path / "test.sqlite3"
    monkeypatch.setattr(users, "DATABASE", path)
    client = TestClient(create_app())
    url = "/settings/users"
    assert client.get(url).json() == []
    assert not path.exists()
    data = dict(name=" Ana ", username="ana", profile="Consulta", active=True)
    assert client.post(url, json=data, headers={"Origin": "https://example.org"}).status_code == 403
    for invalid in [dict(profile="Otro"), dict(name=" "), dict(username="a b"), dict(password="x")]:
        assert client.post(url, json=data | invalid).status_code == 422
    response = client.post(url, json=data)
    assert response.status_code == 201
    assert response.json()["name"] == "Ana"
    assert client.post(url, json=data | dict(username="ANA")).status_code == 409
    assert client.put(url + "/999", json=data).status_code == 404
    target = url + "/" + str(response.json()["id"])
    for profile, active in [("Gestión", False), ("Administrador", True)]:
        update = dict(data, name="Ana Díaz", profile=profile, active=active)
        assert client.put(target, json=update).status_code == 200
        assert client.get(url).json() == [dict(update, id=response.json()["id"])]
    assert "delete" in client.app.openapi()["paths"][url + "/{user_id}"]
    assert set(create_app().openapi()["paths"][url]) == {"get", "post"}

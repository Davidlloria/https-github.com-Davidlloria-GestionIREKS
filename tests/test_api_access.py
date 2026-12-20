from fastapi.testclient import TestClient
from app.api.main import create_app
from app.api.routers import access, users


def test_authentication_and_permissions(tmp_path, monkeypatch):
    monkeypatch.setattr(users, "DATABASE", tmp_path / "users.db")
    monkeypatch.setattr(access, "CODE", tmp_path / "code")
    access.attempts.clear()
    c = TestClient(create_app())
    assert c.get("/health").status_code == 200
    assert c.get("/customers").status_code == 401
    assert c.get("/settings/users").status_code == 401
    assert c.get("/auth/status").json()["setup"]
    password = "Testing-Admin-111"
    body = dict(code=access.CODE.read_text(), name="Admin", username="root", password=password)
    assert c.post("/auth/setup", json=body | {"code":"bad"}).status_code == 403
    admin = {"Authorization":"Bearer " + c.post("/auth/setup", json=body).json()["token"]}
    assert not access.CODE.exists()
    assert c.post("/auth/setup", json=body).status_code == 403
    u = dict(username="test", name="Test", active=True, profile="Consulta")
    assert c.put("/settings/users/1", json=u, headers=admin).status_code == 409
    assert c.post("/settings/users", json=u, headers=admin).status_code == 201
    temp = c.post("/auth/reset/2", headers=admin).json()["password"]

    def login(secret):
        result = c.post("/auth/login", json={"username":"test", "password":secret})
        return {"Authorization":"Bearer " + result.json()["token"]}

    old = login(temp)
    assert c.get("/customers", headers=old).status_code == 403
    changed = c.post("/auth/password", headers=old, json={"current":temp,"password":"new-Password-234"})
    user = {"Authorization":"Bearer " + changed.json()["token"]}
    assert c.get("/auth/me", headers=old).status_code == 401
    assert c.post("/customers", headers=user, json={}).status_code == 403
    assert c.get("/settings/users", headers=user).status_code == 403
    assert c.post("/work/action", headers=user, json={"action":"open"}).status_code == 403
    url = "/auth/permissions"
    policy = dict(profile="Consulta", rights=[0,1,1,1,1,1,1,0])
    assert c.put(url, json=policy, headers=user).status_code == 403
    assert c.put(url, json=policy | {"rights":[15]*8}, headers=admin).status_code == 422
    assert c.put(url, json=policy, headers=admin).status_code == 200
    assert c.get("/auth/me", headers=user).status_code == 401
    user = login("new-Password-234")
    assert c.get("/customers", headers=user).status_code == 403
    assert c.get("/dashboard/summary", headers=user).status_code == 403
    assert c.put("/settings/users/2", headers=admin, json=u | {"active":False}).status_code == 200
    assert c.get("/auth/me", headers=user).status_code == 401
    assert c.post("/auth/login", json={"username":"test","password":"new-Password-234"}).status_code == 401
    target = "/settings/users/2"
    assert c.delete("/settings/users/1", headers=admin).status_code == 409
    assert c.put(target, headers=admin, json=u).status_code == 200
    user = login("new-Password-234")
    assert c.delete("/settings/users/1", headers=user).status_code == 403
    assert c.delete(target, headers=admin).status_code == 204
    assert c.delete(target, headers=admin).status_code == 404
    assert c.get("/auth/me", headers=user).status_code == 401
    assert len(c.get("/settings/users", headers=admin).json()) == 1
    assert c.post("/auth/logout", headers=admin).status_code == 200
    assert c.get("/settings/users", headers=admin).status_code == 401

    assert c.post("/auth/login", json={"username":"root","password":"bad"}).status_code == 401
    assert c.get("/settings/users", headers=admin).status_code == 401
    assert c.get("/auth/status").json() == {"setup":False, "users":["root"]}
    assert not access.CODE.exists()


def test_policy_matrix_and_route_coverage(tmp_path, monkeypatch):
    monkeypatch.setattr(users, "DATABASE", tmp_path / "matrix.db")
    monkeypatch.setattr(access, "CODE", tmp_path / "activation")
    access.attempts.clear()
    c = TestClient(create_app())
    c.get("/auth/status")
    body = dict(code=access.CODE.read_text(), name="Admin", username="admin", password="Testing-Admin-111")
    admin = {"Authorization":"Bearer " + c.post("/auth/setup", json=body).json()["token"]}
    user = dict(username="worker",name="Worker",active=True,profile="Gestión")
    assert c.post("/settings/users",json=user,headers=admin).status_code == 201
    with access.database() as db:
        access.set_password(db, 2, "Test-Worker-123", False)
        token = access.issue(db, 2)["token"]
    worker = {"Authorization":"Bearer " + token}
    assert c.get("/settings/users",headers=worker).status_code == 403
    assert c.post("/customers",headers=worker).status_code == 422
    assert c.delete("/customers/not-real",headers=worker).status_code == 403
    assert c.put("/auth/permissions",headers=admin,json={"profile":"Gestión","rights":[0]*8}).status_code == 200
    assert c.get("/auth/me",headers=worker).status_code == 401
    for path, methods in c.app.openapi()["paths"].items():
        if path.startswith("/auth/") or path == "/health":
            continue
        for verb in methods:
            response = c.request(verb,path)
            assert response.status_code == 401, (path,verb,response.status_code)

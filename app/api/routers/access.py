"""Local authentication and authorization for the desktop API."""
import hashlib
import json
import os
import secrets
import sqlite3
import time
from collections import deque
from contextlib import closing, contextmanager
from pathlib import Path
from threading import Lock
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, SecretStr

from app.api.routers import users

router = APIRouter(prefix="/auth", tags=["auth"], dependencies=[Depends(users.check_origin)])
CODE = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "GestionIREKSReact" / "activacion.txt"
ADMIN = "Administrador"
MODULES = ["customers", "technicians", "agenda", "recipes", "orders", "sales", "work", "settings"]
DEFAULTS = {ADMIN: [15]*8, "Gestión": [7, 7, 7, 7, 7, 1, 7, 0], "Consulta": [1]*7 + [0]}
attempts = deque()
lock = Lock()


def digest(value: str):
    return hashlib.sha256(value.encode()).hexdigest()


def password_hash(value: str, salt: bytes):
    return hashlib.pbkdf2_hmac("sha256", value.encode(), salt, 600000)


@contextmanager
def database():
    with closing(sqlite3.connect(users.DATABASE, timeout=10)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        db.execute(users.SCHEMA)
        db.execute("CREATE TABLE IF NOT EXISTS credentials(id INTEGER PRIMARY KEY,salt BLOB,hash BLOB,temporary INTEGER)")
        db.execute("CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,id INTEGER,expires REAL)")
        db.execute("CREATE TABLE IF NOT EXISTS permissions(profile TEXT PRIMARY KEY,rights TEXT)")
        yield db


def configured(db):
    return db.execute("SELECT 1 FROM credentials LIMIT 1").fetchone() is not None


def set_password(db, uid, secret, temporary):
    salt = secrets.token_bytes(16)
    db.execute("INSERT OR REPLACE INTO credentials VALUES(?,?,?,?)",
               (uid, salt, password_hash(secret, salt), temporary))
    db.execute("DELETE FROM sessions WHERE id=?", (uid,))


def check_password(row, secret):
    if not row or not secrets.compare_digest(password_hash(secret, row["salt"]), row["hash"]):
        raise HTTPException(401, "Credenciales incorrectas")


def limit():
    with lock:
        now = time.monotonic()
        while attempts and now - attempts[0] > 60:
            attempts.popleft()
        if len(attempts) >= 15:
            raise HTTPException(429, "Espera un minuto antes de volver a intentarlo")
        attempts.append(now)


def rights(db, profile):
    row = db.execute("SELECT rights FROM permissions WHERE profile=?", (profile,)).fetchone()
    return json.loads(row[0]) if row else DEFAULTS[profile]


def token(request):
    return digest(request.headers.get("authorization", "").removeprefix("Bearer "))


def identity(db, request):
    row = db.execute("""SELECT u.id,u.name,u.profile,c.temporary FROM users u JOIN sessions s USING(id)
        JOIN credentials c USING(id) WHERE s.token=? AND s.expires>? AND u.active=1""",
        (token(request), time.time())).fetchone()
    if not row:
        raise HTTPException(401, "Inicia sesión")
    return dict(row) | {"rights": rights(db, row["profile"])}


def issue(db, uid):
    secret = secrets.token_urlsafe(32)
    db.execute("DELETE FROM sessions WHERE expires<=?", (time.time(),))
    db.execute("INSERT INTO sessions VALUES(?,?,?)", (digest(secret), uid, time.time()+28800))
    return {"token": secret}


@router.get("/status")
def status():
    with database() as db:
        if not configured(db):
            CODE.parent.mkdir(parents=True, exist_ok=True)
            if not CODE.exists():
                with CODE.open("x", encoding="utf8") as f:
                    f.write(secrets.token_hex(12))
            return {"setup": True, "users": []}
        return {"setup": False, "users": [r[0] for r in db.execute(
            "SELECT username FROM users WHERE active=1 ORDER BY username")]}


class Setup(BaseModel):
    code: SecretStr
    name: str = Field(min_length=1, max_length=100)
    username: str = Field(pattern=r"^[a-zA-Z0-9._-]{1,48}$")
    password: SecretStr = Field(min_length=12, max_length=256)


@router.post("/setup")
def setup(body: Setup):
    limit()
    with database() as db:
        if configured(db) or not CODE.exists() or not secrets.compare_digest(
                CODE.read_bytes(), body.code.get_secret_value().strip().encode()):
            raise HTTPException(403, "Activación no disponible o código incorrecto")
        if not body.name.strip():
            raise HTTPException(400, "Nombre obligatorio")
        try:
            uid = db.execute("INSERT INTO users(name,username,profile,active) VALUES(?,?,?,1)",
                             (body.name.strip(), body.username, ADMIN)).lastrowid
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Usuario en uso") from None
        set_password(db, uid, body.password.get_secret_value(), False)
        result = issue(db, uid)
    CODE.unlink(missing_ok=True)
    return result


class Login(BaseModel):
    username: str
    password: SecretStr = Field(max_length=256)


@router.post("/login")
def login(body: Login):
    limit()
    with database() as db:
        row = db.execute("SELECT * FROM users JOIN credentials USING(id) WHERE active=1 AND username=?",
                         (body.username,)).fetchone()
        check_password(row, body.password.get_secret_value())
        return issue(db, row["id"])


@router.get("/me")
def me(request: Request):
    with database() as db:
        return identity(db, request)


@router.post("/logout")
def logout(request: Request):
    with database() as db:
        db.execute("DELETE FROM sessions WHERE token=?", (token(request),))
    return {}


class Change(BaseModel):
    current: SecretStr = Field(max_length=256)
    password: SecretStr = Field(min_length=12, max_length=256)


@router.post("/password")
def change(body: Change, request: Request):
    limit()
    with database() as db:
        uid = identity(db, request)["id"]
        check_password(db.execute("SELECT * FROM credentials WHERE id=?", (uid,)).fetchone(),
                       body.current.get_secret_value())
        if body.current == body.password:
            raise HTTPException(400, "Elige una contraseña distinta")
        set_password(db, uid, body.password.get_secret_value(), False)
        return issue(db, uid)


@router.post("/reset/{uid}")
def reset(uid: int, request: Request):
    with database() as db:
        admin = identity(db, request)
        if admin["profile"] != ADMIN or admin["temporary"] or uid == admin["id"]:
            raise HTTPException(403, "Usa Cambiar contraseña para tu propia cuenta")
        if not db.execute("SELECT 1 FROM users WHERE id=? AND active=1", (uid,)).fetchone():
            raise HTTPException(404, "Usuario no disponible")
        secret = secrets.token_urlsafe(15)
        set_password(db, uid, secret, True)
        return {"password": secret}


@router.get("/permissions")
def permissions(request: Request):
    with database() as db:
        user = identity(db, request)
        if user["profile"] != ADMIN or user["temporary"]:
            raise HTTPException(403, "Acceso denegado")
        return {p: rights(db, p) for p in DEFAULTS}


class Policy(BaseModel):
    profile: Literal["Gestión", "Consulta"]
    rights: list[int] = Field(min_length=8, max_length=8)


@router.put("/permissions")
def update_permissions(body: Policy, request: Request):
    with database() as db:
        user = identity(db, request)
        if user["profile"] != ADMIN or user["temporary"]:
            raise HTTPException(403, "Acceso denegado")
        if body.rights[-1] or any(v < 0 or v > (1 if body.profile == "Consulta" else 15)
                                  or (v and not v & 1) for v in body.rights):
            raise HTTPException(422, "Perfil no válido")
        db.execute("INSERT OR REPLACE INTO permissions VALUES(?,?)", (body.profile, json.dumps(body.rights)))
        db.execute("DELETE FROM sessions WHERE id IN (SELECT id FROM users WHERE profile=?)", (body.profile,))
    return {}


def principal(request: Request):
    users.check_origin(request)
    if not request.headers.get("authorization","").startswith("Bearer "):
        raise HTTPException(401, "Inicia sesión")
    with database() as db:
        account = identity(db, request)
    if account["temporary"]:
        raise HTTPException(403, "Cambia la contraseña temporal")
    return account


async def authorize(request: Request, account=Depends(principal)):
    path = request.scope["route"].path
    module = path.split("/")[1]
    if module == "dashboard":
        module = path.split("/")[2]
    module = {"contacts":"customers", "distributors":"technicians", "courses":"agenda",
              "ingredients":"recipes", "warehouse":"orders", "objectives":"sales"}.get(module, module)
    if module == "summary":
        if all(account["rights"][i] & 1 for i in [0,2,4,5]):
            return
        raise HTTPException(403, "Resumen restringido")
    action = {"GET":1, "POST":2, "PUT":4, "PATCH":4, "DELETE":8}.get(request.method)
    if path.startswith("/customers/listings"):
        action = 1
    if path == "/work/action":
        try:
            command = (await request.json()).get("action")
        except (ValueError, AttributeError):
            raise HTTPException(400, "Acción no válida") from None
        action = {"create":2,"move":4,"rename":4,"open":4,"recycle":8}.get(command)
    if "/import/" in path or path.endswith("/adjustments"):
        action = 6
    if module not in MODULES or not action or account["rights"][MODULES.index(module)] & action != action:
        raise HTTPException(403, "Acceso denegado")
    request.state.actor = account["id"]

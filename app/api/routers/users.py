"""Local user directory. Credentials are stored separately."""
import sqlite3
from contextlib import closing
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core.config import DATA_DIR

DATABASE = DATA_DIR / "usuarios_react.sqlite3"


SCHEMA = """CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY, name TEXT NOT NULL,
            username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            profile TEXT NOT NULL, active INTEGER NOT NULL
        )"""


def check_origin(request: Request):
    origin = request.headers.get("origin")
    if origin and origin not in {"http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:8000"}:
        raise HTTPException(403, "Origen no permitido")


router = APIRouter(prefix="/settings/users", tags=["users"], dependencies=[Depends(check_origin)])


class UserInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=100)
    username: str = Field(min_length=1, max_length=48, pattern=r"^[A-Za-z0-9._-]+$")
    profile: Literal["Administrador", "Gestión", "Consulta"]
    active: bool


class User(UserInput):
    id: int


@router.get("")
def users() -> list[User]:
    if not DATABASE.exists():
        return []
    with closing(sqlite3.connect(DATABASE.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        return [User(**row) for row in db.execute("SELECT * FROM users ORDER BY name COLLATE NOCASE, id")]


def save(data: UserInput, user_id: int | None = None) -> User:
    if user_id is not None and not DATABASE.exists():
        raise HTTPException(404, "Usuario no encontrado")
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(SCHEMA)
        values = (data.name, data.username, data.profile, data.active)
        try:
            if user_id is None:
                result = db.execute("INSERT INTO users(name,username,profile,active) VALUES(?,?,?,?)", values)
                user_id = result.lastrowid
            else:
                result = db.execute("UPDATE users SET name=?,username=?,profile=?,active=? WHERE id=?",
                                    (*values, user_id))
                if not result.rowcount:
                    raise HTTPException(404, "Usuario no encontrado")
                if db.execute("SELECT 1 FROM sqlite_master WHERE name='credentials'").fetchone():
                    require_admin_remaining(db)
                    db.execute("DELETE FROM sessions WHERE id=?", (user_id,))
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, "Nombre de usuario en uso") from exc
        return User(id=user_id, **data.model_dump())


@router.post("", status_code=201)
def create_user(data: UserInput) -> User:
    return save(data)


@router.put("/{user_id}")
def edit_user(user_id: int, data: UserInput, request: Request) -> User:
    if user_id == request.state.actor:
        raise HTTPException(409, "No puedes editar tu propia cuenta desde esta ficha")
    return save(data, user_id)


def require_admin_remaining(db: sqlite3.Connection):
    if not db.execute("""SELECT 1 FROM users JOIN credentials USING(id)
            WHERE active=1 AND profile='Administrador' AND temporary=0""").fetchone():
        raise HTTPException(409, "Debe quedar un administrador activo con contraseña definitiva")


@router.delete("/{user_id}", status_code=204)
def delete_user(user_id: int, request: Request):
    actor = request.state.actor
    if user_id == actor:
        raise HTTPException(409, "No puedes eliminar tu propia cuenta")
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM users WHERE id=? AND profile='Administrador' AND active=1",
                          (actor,)).fetchone():
            raise HTTPException(403, "Solo un administrador puede eliminar usuarios")
        if not db.execute("SELECT 1 FROM users WHERE id=?", (user_id,)).fetchone():
            raise HTTPException(404, "Usuario no encontrado")
        db.execute("DELETE FROM sessions WHERE id=?", (user_id,))
        db.execute("DELETE FROM credentials WHERE id=?", (user_id,))
        db.execute("DELETE FROM users WHERE id=?", (user_id,))
        require_admin_remaining(db)

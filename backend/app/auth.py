from __future__ import annotations

import hashlib
import re
import secrets
import sqlite3
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, field_validator

from app.database import (
    DEFAULT_COLUMN_TITLES,
    connect_database,
    hash_password,
    transaction,
    utc_now,
    verify_password,
)

SESSION_COOKIE = "pm_session"
SESSION_DAYS = 30
USERNAME_PATTERN = re.compile(r"^[a-z0-9_.-]{3,32}$")

router = APIRouter(prefix="/api", tags=["auth"])


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class User(BaseModel):
    id: str
    username: str
    display_name: str


def clean_display_name(value: str) -> str:
    value = value.strip()
    if not value or len(value) > 60:
        raise ValueError("Display name must be 1-60 characters.")
    return value


def check_password_strength(value: str) -> str:
    if len(value) < 8:
        raise ValueError("Password must be at least 8 characters.")
    return value


class RegisterRequest(RequestModel):
    username: str
    password: str
    display_name: str | None = None

    @field_validator("username")
    @classmethod
    def valid_username(cls, value: str) -> str:
        value = value.strip().lower()
        if not USERNAME_PATTERN.match(value):
            raise ValueError(
                "Username must be 3-32 characters: letters, numbers, '.', '_' or '-'."
            )
        return value

    @field_validator("password")
    @classmethod
    def strong_password(cls, value: str) -> str:
        return check_password_strength(value)

    @field_validator("display_name")
    @classmethod
    def valid_display_name(cls, value: str | None) -> str | None:
        return None if value is None or not value.strip() else clean_display_name(value)


class LoginRequest(RequestModel):
    username: str
    password: str


class ProfileUpdateRequest(RequestModel):
    display_name: str | None = None
    current_password: str | None = None
    new_password: str | None = None

    @field_validator("display_name")
    @classmethod
    def valid_display_name(cls, value: str | None) -> str | None:
        return None if value is None else clean_display_name(value)

    @field_validator("new_password")
    @classmethod
    def strong_password(cls, value: str | None) -> str | None:
        return None if value is None else check_password_strength(value)


def get_connection() -> Iterator[sqlite3.Connection]:
    connection = connect_database()
    try:
        yield connection
    finally:
        connection.close()


Connection = Annotated[sqlite3.Connection, Depends(get_connection)]


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def row_to_user(row: sqlite3.Row) -> User:
    return User(id=row["id"], username=row["username"], display_name=row["display_name"])


def get_current_user(
    connection: Connection,
    pm_session: Annotated[str | None, Cookie()] = None,
) -> User:
    if pm_session:
        row = connection.execute(
            """
            SELECT users.id, users.username, users.display_name
            FROM sessions JOIN users ON users.id = sessions.user_id
            WHERE sessions.token_hash = ? AND sessions.expires_at > ?
            """,
            (hash_token(pm_session), utc_now()),
        ).fetchone()
        if row is not None:
            return row_to_user(row)
    raise HTTPException(status_code=401, detail="Sign in required.")


CurrentUser = Annotated[User, Depends(get_current_user)]


def start_session(connection: sqlite3.Connection, response: Response, user_id: str) -> None:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=SESSION_DAYS)
    connection.execute(
        "DELETE FROM sessions WHERE expires_at <= ?", (utc_now(),)
    )
    connection.execute(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        (
            hash_token(token),
            user_id,
            utc_now(),
            expires.isoformat(timespec="seconds").replace("+00:00", "Z"),
        ),
    )
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_DAYS * 24 * 3600,
        httponly=True,
        samesite="lax",
    )


def create_board(
    connection: sqlite3.Connection,
    owner_id: str,
    title: str,
    description: str = "",
    column_titles: tuple[str, ...] = DEFAULT_COLUMN_TITLES,
) -> str:
    board_id = f"board-{uuid4().hex}"
    now = utc_now()
    connection.execute(
        "INSERT INTO boards (id, title, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        (board_id, title, description, now, now),
    )
    connection.execute(
        "INSERT INTO board_members (board_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)",
        (board_id, owner_id, now),
    )
    connection.executemany(
        "INSERT INTO columns (id, board_id, position, title) VALUES (?, ?, ?, ?)",
        [
            (f"col-{uuid4().hex}", board_id, position, column_title)
            for position, column_title in enumerate(column_titles)
        ],
    )
    return board_id


@router.post("/auth/register", response_model=User, status_code=201)
def register(request: RegisterRequest, response: Response, connection: Connection) -> User:
    user = User(
        id=f"user-{uuid4().hex}",
        username=request.username,
        display_name=request.display_name or request.username,
    )
    with transaction(connection):
        if connection.execute(
            "SELECT 1 FROM users WHERE username = ?", (user.username,)
        ).fetchone():
            raise HTTPException(status_code=409, detail="That username is taken.")
        connection.execute(
            """
            INSERT INTO users (id, username, display_name, password_hash, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (user.id, user.username, user.display_name, hash_password(request.password), utc_now()),
        )
        create_board(connection, user.id, "My first board", "A place to get started.")
        start_session(connection, response, user.id)
    return user


@router.post("/auth/login", response_model=User)
def login(request: LoginRequest, response: Response, connection: Connection) -> User:
    row = connection.execute(
        "SELECT id, username, display_name, password_hash FROM users WHERE username = ?",
        (request.username.strip().lower(),),
    ).fetchone()
    if row is None or not row["password_hash"] or not verify_password(
        request.password, row["password_hash"]
    ):
        raise HTTPException(status_code=401, detail="Incorrect username or password.")
    with transaction(connection):
        start_session(connection, response, row["id"])
    return row_to_user(row)


@router.post("/auth/logout", status_code=204)
def logout(
    connection: Connection,
    pm_session: Annotated[str | None, Cookie()] = None,
) -> Response:
    if pm_session:
        with transaction(connection):
            connection.execute(
                "DELETE FROM sessions WHERE token_hash = ?", (hash_token(pm_session),)
            )
    response = Response(status_code=204)
    response.delete_cookie(SESSION_COOKIE)
    return response


@router.get("/auth/me", response_model=User)
def read_me(user: CurrentUser) -> User:
    return user


@router.patch("/auth/me", response_model=User)
def update_me(
    request: ProfileUpdateRequest,
    user: CurrentUser,
    connection: Connection,
    pm_session: Annotated[str | None, Cookie()] = None,
) -> User:
    with transaction(connection):
        if request.new_password is not None:
            stored = connection.execute(
                "SELECT password_hash FROM users WHERE id = ?", (user.id,)
            ).fetchone()["password_hash"]
            if not request.current_password or not verify_password(
                request.current_password, stored
            ):
                raise HTTPException(status_code=403, detail="Current password is incorrect.")
            connection.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (hash_password(request.new_password), user.id),
            )
            # Sign out every other session; this one (already authenticated) stays.
            connection.execute(
                "DELETE FROM sessions WHERE user_id = ? AND token_hash != ?",
                (user.id, hash_token(pm_session or "")),
            )
        if request.display_name is not None:
            connection.execute(
                "UPDATE users SET display_name = ? WHERE id = ?",
                (request.display_name, user.id),
            )
            user = user.model_copy(update={"display_name": request.display_name})
    return user


@router.get("/users", response_model=list[User])
def search_users(q: str, user: CurrentUser, connection: Connection) -> list[User]:
    """Find other users to share a board with, by username or display name prefix."""
    term = q.strip().lower()
    if not term:
        return []
    pattern = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    rows = connection.execute(
        """
        SELECT id, username, display_name FROM users
        WHERE id != ? AND (username LIKE ? ESCAPE '\\' OR lower(display_name) LIKE ? ESCAPE '\\')
        ORDER BY username LIMIT 10
        """,
        (user.id, pattern, pattern),
    ).fetchall()
    return [row_to_user(row) for row in rows]

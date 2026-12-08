from __future__ import annotations

import json
import sqlite3
from datetime import date
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.auth import Connection, CurrentUser, User, create_board
from app.database import transaction, utc_now

router = APIRouter(prefix="/api/boards", tags=["boards"])
me_router = APIRouter(prefix="/api/me", tags=["me"])

Role = Literal["owner", "editor", "viewer"]
Priority = Literal["low", "medium", "high", "urgent"]
EDITORS: tuple[Role, ...] = ("owner", "editor")
MAX_LABELS = 10
MAX_LABEL_LENGTH = 24


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


def clean_title(value: str, what: str = "Title") -> str:
    value = value.strip()
    if not value:
        raise ValueError(f"{what} cannot be blank.")
    if len(value) > 200:
        raise ValueError(f"{what} must be at most 200 characters.")
    return value


def clean_labels(labels: list[str]) -> list[str]:
    cleaned: list[str] = []
    for label in labels:
        label = label.strip()
        if not label or len(label) > MAX_LABEL_LENGTH:
            raise ValueError(f"Labels must be 1-{MAX_LABEL_LENGTH} characters.")
        if label.lower() not in (existing.lower() for existing in cleaned):
            cleaned.append(label)
    if len(cleaned) > MAX_LABELS:
        raise ValueError(f"A card can have at most {MAX_LABELS} labels.")
    return cleaned


# ---- Response models ----


class Member(User):
    role: Role


class ColumnResponse(BaseModel):
    id: str
    title: str
    cardIds: list[str]


class CardResponse(BaseModel):
    id: str
    title: str
    details: str
    priority: Priority | None = None
    due_date: str | None = None
    assignee_id: str | None = None
    labels: list[str] = []
    comment_count: int = 0
    review_at: str | None = None
    done_at: str | None = None
    created_at: str
    updated_at: str


class BoardResponse(BaseModel):
    id: str
    title: str
    description: str
    role: Role
    columns: list[ColumnResponse]
    cards: dict[str, CardResponse]
    members: list[Member]


class BoardSummary(BaseModel):
    id: str
    title: str
    description: str
    role: Role
    owner: User
    member_count: int
    card_count: int
    done_count: int
    updated_at: str


class AssignedCard(BaseModel):
    card: CardResponse
    board_id: str
    board_title: str
    column_id: str
    column_title: str


class NotificationResponse(BaseModel):
    id: int
    actor: User | None
    board_id: str
    card_id: str | None
    message: str
    created_at: str
    read: bool


class NotificationsResponse(BaseModel):
    unread: int
    items: list[NotificationResponse]


class MarkReadRequest(RequestModel):
    ids: list[int] | None = None


class CommentResponse(BaseModel):
    id: str
    card_id: str
    author: User
    body: str
    created_at: str


class ActivityResponse(BaseModel):
    id: int
    user: User | None
    message: str
    created_at: str


# ---- Request models ----


class BoardCreateRequest(RequestModel):
    title: str
    description: str = ""

    @field_validator("title")
    @classmethod
    def valid_title(cls, value: str) -> str:
        return clean_title(value, "Board title")

    @field_validator("description")
    @classmethod
    def strip_description(cls, value: str) -> str:
        return value.strip()


class BoardUpdateRequest(RequestModel):
    title: str | None = None
    description: str | None = None

    @field_validator("title")
    @classmethod
    def valid_title(cls, value: str | None) -> str | None:
        return None if value is None else clean_title(value, "Board title")

    @field_validator("description")
    @classmethod
    def strip_description(cls, value: str | None) -> str | None:
        return None if value is None else value.strip()


class MemberAddRequest(RequestModel):
    username: str
    role: Literal["editor", "viewer"] = "editor"


class MemberUpdateRequest(RequestModel):
    role: Literal["editor", "viewer"]


class ColumnRequest(RequestModel):
    title: str

    @field_validator("title")
    @classmethod
    def valid_title(cls, value: str) -> str:
        return clean_title(value, "Column title")


class CardFields(RequestModel):
    """Optional card attributes shared by create and update requests."""

    details: str | None = None
    priority: Priority | None = None
    due_date: date | None = None
    assignee_id: str | None = None
    labels: list[str] | None = None

    @field_validator("labels")
    @classmethod
    def valid_labels(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else clean_labels(value)


class CardCreateRequest(CardFields):
    title: str

    @field_validator("title")
    @classmethod
    def valid_title(cls, value: str) -> str:
        return clean_title(value, "Card title")


class CardUpdateRequest(CardFields):
    title: str | None = None

    @field_validator("title")
    @classmethod
    def valid_title(cls, value: str | None) -> str | None:
        return None if value is None else clean_title(value, "Card title")

    @model_validator(mode="after")
    def require_an_update(self) -> CardUpdateRequest:
        if not self.model_fields_set:
            raise ValueError("Provide at least one field to update.")
        if "title" in self.model_fields_set and self.title is None:
            raise ValueError("Card title cannot be blank.")
        return self


class MoveColumnRequest(RequestModel):
    position: int = Field(ge=0)


class MoveCardRequest(RequestModel):
    column_id: str
    position: int | None = Field(default=None, ge=0)


class CommentRequest(RequestModel):
    body: str

    @field_validator("body")
    @classmethod
    def valid_body(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Comment cannot be blank.")
        if len(value) > 4000:
            raise ValueError("Comment must be at most 4000 characters.")
        return value


# ---- Access control ----


def require_role(
    connection: sqlite3.Connection,
    board_id: str,
    user_id: str,
    allowed: tuple[Role, ...] = ("owner", "editor", "viewer"),
) -> Role:
    row = connection.execute(
        "SELECT role FROM board_members WHERE board_id = ? AND user_id = ?",
        (board_id, user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Board not found.")
    if row["role"] not in allowed:
        raise HTTPException(
            status_code=403, detail="You do not have permission to change this board."
        )
    return row["role"]


def get_board_column(
    connection: sqlite3.Connection, board_id: str, column_id: str, status: int = 404
) -> sqlite3.Row:
    column = connection.execute(
        "SELECT id, title FROM columns WHERE id = ? AND board_id = ?",
        (column_id, board_id),
    ).fetchone()
    if column is None:
        raise HTTPException(status_code=status, detail="Column not found.")
    return column


def get_board_card(
    connection: sqlite3.Connection, board_id: str, card_id: str, status: int = 404
) -> sqlite3.Row:
    card = connection.execute(
        """
        SELECT cards.id, cards.column_id, cards.title
        FROM cards JOIN columns ON columns.id = cards.column_id
        WHERE cards.id = ? AND columns.board_id = ?
        """,
        (card_id, board_id),
    ).fetchone()
    if card is None:
        raise HTTPException(status_code=status, detail="Card not found.")
    return card


def check_assignee(connection: sqlite3.Connection, board_id: str, user_id: str | None) -> None:
    if user_id is None:
        return
    if not connection.execute(
        "SELECT 1 FROM board_members WHERE board_id = ? AND user_id = ?",
        (board_id, user_id),
    ).fetchone():
        raise HTTPException(status_code=422, detail="Assignee must be a board member.")


# ---- Shared board helpers (used by REST routes and the AI) ----


def log_activity(
    connection: sqlite3.Connection, board_id: str, user_id: str | None, message: str
) -> None:
    now = utc_now()
    connection.execute(
        "INSERT INTO activity (board_id, user_id, message, created_at) VALUES (?, ?, ?, ?)",
        (board_id, user_id, message, now),
    )
    connection.execute("UPDATE boards SET updated_at = ? WHERE id = ?", (now, board_id))


def notify(
    connection: sqlite3.Connection,
    user_id: str | None,
    actor_id: str | None,
    board_id: str,
    message: str,
    card_id: str | None = None,
) -> None:
    """Tell user_id about something actor_id did. Nobody is notified of their own actions."""
    if user_id is None or user_id == actor_id:
        return
    connection.execute(
        """
        INSERT INTO notifications (user_id, actor_id, board_id, card_id, message, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (user_id, actor_id, board_id, card_id, message, utc_now()),
    )


def board_title(connection: sqlite3.Connection, board_id: str) -> str:
    return connection.execute("SELECT title FROM boards WHERE id = ?", (board_id,)).fetchone()[0]


def notify_assignment(
    connection: sqlite3.Connection, board_id: str, card: CardResponse, actor_id: str | None
) -> None:
    notify(
        connection,
        card.assignee_id,
        actor_id,
        board_id,
        f"assigned you “{card.title}” on {board_title(connection, board_id)}",
        card.id,
    )


def row_to_card(row: sqlite3.Row) -> CardResponse:
    return CardResponse(
        id=row["id"],
        title=row["title"],
        details=row["details"],
        priority=row["priority"],
        due_date=row["due_date"],
        assignee_id=row["assignee_id"],
        labels=json.loads(row["labels"]),
        comment_count=row["comment_count"],
        review_at=row["review_at"],
        done_at=row["done_at"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


CARD_SELECT = """
    SELECT cards.*, (SELECT COUNT(*) FROM comments WHERE comments.card_id = cards.id) AS comment_count
    FROM cards
"""


def load_card(connection: sqlite3.Connection, card_id: str) -> CardResponse:
    return row_to_card(
        connection.execute(f"{CARD_SELECT} WHERE cards.id = ?", (card_id,)).fetchone()
    )


def load_members(connection: sqlite3.Connection, board_id: str) -> list[Member]:
    rows = connection.execute(
        """
        SELECT users.id, users.username, users.display_name, board_members.role
        FROM board_members JOIN users ON users.id = board_members.user_id
        WHERE board_members.board_id = ?
        ORDER BY CASE board_members.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END,
                 users.display_name
        """,
        (board_id,),
    ).fetchall()
    return [Member(**dict(row)) for row in rows]


def load_board(connection: sqlite3.Connection, board_id: str, user_id: str) -> BoardResponse:
    role = require_role(connection, board_id, user_id)
    board = connection.execute(
        "SELECT id, title, description FROM boards WHERE id = ?", (board_id,)
    ).fetchone()
    column_rows = connection.execute(
        "SELECT id, title FROM columns WHERE board_id = ? ORDER BY position",
        (board_id,),
    ).fetchall()
    card_rows = connection.execute(
        f"""
        {CARD_SELECT}
        JOIN columns ON columns.id = cards.column_id
        WHERE columns.board_id = ?
        ORDER BY columns.position, cards.position
        """,
        (board_id,),
    ).fetchall()

    card_ids_by_column: dict[str, list[str]] = {column["id"]: [] for column in column_rows}
    cards = {}
    for row in card_rows:
        card_ids_by_column[row["column_id"]].append(row["id"])
        cards[row["id"]] = row_to_card(row)

    return BoardResponse(
        id=board["id"],
        title=board["title"],
        description=board["description"],
        role=role,
        columns=[
            ColumnResponse(id=column["id"], title=column["title"], cardIds=card_ids_by_column[column["id"]])
            for column in column_rows
        ],
        cards=cards,
        members=load_members(connection, board_id),
    )


def get_card_ids(connection: sqlite3.Connection, column_id: str) -> list[str]:
    rows = connection.execute(
        "SELECT id FROM cards WHERE column_id = ? ORDER BY position",
        (column_id,),
    ).fetchall()
    return [row["id"] for row in rows]


def save_order(
    connection: sqlite3.Connection, column_id: str, card_ids: list[str]
) -> None:
    """Place card_ids in column_id at positions 0..n-1.

    card_ids must list every card that ends up in the column. Cards are first
    parked above the column's highest position so that no two cards share a
    position at any point, as required by UNIQUE (column_id, position).
    """
    parked = connection.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM cards WHERE column_id = ?",
        (column_id,),
    ).fetchone()[0]
    for index, card_id in enumerate(card_ids):
        connection.execute(
            "UPDATE cards SET column_id = ?, position = ? WHERE id = ?",
            (column_id, parked + index, card_id),
        )
    for index, card_id in enumerate(card_ids):
        connection.execute(
            "UPDATE cards SET position = ? WHERE id = ?", (index, card_id)
        )


def check_position(position: int | None, card_ids: list[str]) -> int:
    if position is None:
        return len(card_ids)
    if position > len(card_ids):
        raise HTTPException(
            status_code=422,
            detail="Position must be within the destination column.",
        )
    return position


EDITABLE_CARD_FIELDS = ("title", "details", "priority", "due_date", "assignee_id", "labels")


def to_column_value(field: str, value):
    """Convert a validated field value for storage. None clears labels and details."""
    if field == "labels":
        return json.dumps(value or [])
    if field == "due_date" and value is not None:
        return value.isoformat() if isinstance(value, date) else date.fromisoformat(value).isoformat()
    if field == "details":
        return (value or "").strip()
    return value


def enter_column(
    connection: sqlite3.Connection,
    card_id: str,
    from_column_id: str | None,
    to_column_id: str,
    actor_id: str | None,
) -> None:
    """Record a card entering a column (from None when created) and stamp its stage.

    review_at / done_at are set on entering the board's second-to-last / last
    column. Entering review clears done_at; entering an earlier column clears both.
    """
    now = utc_now()
    connection.execute(
        """
        INSERT INTO card_moves (card_id, from_column_id, to_column_id, user_id, moved_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (card_id, from_column_id, to_column_id, actor_id, now),
    )
    later_columns = connection.execute(
        """
        SELECT COUNT(*) FROM columns AS other JOIN columns AS target ON other.board_id = target.board_id
        WHERE target.id = ? AND other.position > target.position
        """,
        (to_column_id,),
    ).fetchone()[0]
    if later_columns == 0:
        connection.execute("UPDATE cards SET done_at = ? WHERE id = ?", (now, card_id))
    elif later_columns == 1:
        connection.execute(
            "UPDATE cards SET review_at = ?, done_at = NULL WHERE id = ?", (now, card_id)
        )
    else:
        connection.execute(
            "UPDATE cards SET review_at = NULL, done_at = NULL WHERE id = ?", (card_id,)
        )


def insert_card(
    connection: sqlite3.Connection,
    board_id: str,
    column_id: str,
    title: str,
    fields: dict | None = None,
    position: int | None = None,
    actor_id: str | None = None,
) -> CardResponse:
    """Create a card. fields may hold details, priority, due_date, assignee_id, labels.

    The assignee (if any, and not actor_id) is notified.
    """
    fields = {
        key: value
        for key, value in (fields or {}).items()
        if key in EDITABLE_CARD_FIELDS and value is not None
    }
    check_assignee(connection, board_id, fields.get("assignee_id"))
    card_ids = get_card_ids(connection, column_id)
    position = check_position(position, card_ids)
    card_id = f"card-{uuid4().hex}"
    now = utc_now()
    values = {
        "details": "",
        "labels": [],
        **fields,
        "title": title,
    }
    columns = list(values)
    connection.execute(
        f"""
        INSERT INTO cards (id, column_id, position, created_at, updated_at, {", ".join(columns)})
        VALUES (?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM cards WHERE column_id = ?), ?, ?,
                {", ".join("?" for _ in columns)})
        """,
        (card_id, column_id, column_id, now, now, *(to_column_value(c, values[c]) for c in columns)),
    )
    card_ids.insert(position, card_id)
    save_order(connection, column_id, card_ids)
    enter_column(connection, card_id, None, column_id, actor_id)
    card = load_card(connection, card_id)
    notify_assignment(connection, board_id, card, actor_id)
    return card


def edit_card(
    connection: sqlite3.Connection,
    board_id: str,
    card_id: str,
    changes: dict,
    actor_id: str | None = None,
) -> CardResponse:
    """Apply changes (a subset of EDITABLE_CARD_FIELDS); None clears optional fields.

    A newly assigned user (other than actor_id) is notified.
    """
    changes = {key: value for key, value in changes.items() if key in EDITABLE_CARD_FIELDS}
    previous_assignee = connection.execute(
        "SELECT assignee_id FROM cards WHERE id = ?", (card_id,)
    ).fetchone()[0]
    if "assignee_id" in changes:
        check_assignee(connection, board_id, changes["assignee_id"])
    assignments = [f"{field} = ?" for field in changes]
    values = [to_column_value(field, value) for field, value in changes.items()]
    connection.execute(
        f"UPDATE cards SET {', '.join(assignments + ['updated_at = ?'])} WHERE id = ?",
        (*values, utc_now(), card_id),
    )
    card = load_card(connection, card_id)
    if card.assignee_id != previous_assignee:
        notify_assignment(connection, board_id, card, actor_id)
    return card


def remove_card(
    connection: sqlite3.Connection, card_id: str, column_id: str
) -> None:
    connection.execute("DELETE FROM cards WHERE id = ?", (card_id,))
    save_order(connection, column_id, get_card_ids(connection, column_id))


def relocate_card(
    connection: sqlite3.Connection,
    card_id: str,
    source_column_id: str,
    target_column_id: str,
    position: int | None,
    actor_id: str | None = None,
) -> None:
    source_ids = get_card_ids(connection, source_column_id)
    source_ids.remove(card_id)
    if source_column_id == target_column_id:
        destination_ids = source_ids
    else:
        destination_ids = get_card_ids(connection, target_column_id)
    destination_ids.insert(check_position(position, destination_ids), card_id)
    save_order(connection, target_column_id, destination_ids)
    if source_column_id != target_column_id:
        save_order(connection, source_column_id, source_ids)
        enter_column(connection, card_id, source_column_id, target_column_id, actor_id)
    connection.execute(
        "UPDATE cards SET updated_at = ? WHERE id = ?", (utc_now(), card_id)
    )


# ---- Boards ----


@router.get("", response_model=list[BoardSummary])
def list_boards(user: CurrentUser, connection: Connection) -> list[BoardSummary]:
    rows = connection.execute(
        """
        SELECT boards.id, boards.title, boards.description, boards.updated_at, mine.role,
               owner.id AS owner_id, owner.username AS owner_username,
               owner.display_name AS owner_display_name,
               (SELECT COUNT(*) FROM board_members WHERE board_id = boards.id) AS member_count,
               (SELECT COUNT(*) FROM cards JOIN columns ON columns.id = cards.column_id
                WHERE columns.board_id = boards.id) AS card_count,
               (SELECT COUNT(*) FROM cards JOIN columns ON columns.id = cards.column_id
                WHERE columns.board_id = boards.id
                  AND columns.position = (SELECT MAX(position) FROM columns WHERE board_id = boards.id)
               ) AS done_count
        FROM boards
        JOIN board_members AS mine ON mine.board_id = boards.id AND mine.user_id = ?
        JOIN board_members AS owner_link ON owner_link.board_id = boards.id AND owner_link.role = 'owner'
        JOIN users AS owner ON owner.id = owner_link.user_id
        ORDER BY boards.updated_at DESC, boards.title
        """,
        (user.id,),
    ).fetchall()
    return [
        BoardSummary(
            id=row["id"],
            title=row["title"],
            description=row["description"],
            role=row["role"],
            owner=User(id=row["owner_id"], username=row["owner_username"], display_name=row["owner_display_name"]),
            member_count=row["member_count"],
            card_count=row["card_count"],
            done_count=row["done_count"],
            updated_at=row["updated_at"],
        )
        for row in rows
    ]


@router.post("", response_model=BoardResponse, status_code=201)
def add_board(request: BoardCreateRequest, user: CurrentUser, connection: Connection) -> BoardResponse:
    with transaction(connection):
        board_id = create_board(connection, user.id, request.title, request.description)
        log_activity(connection, board_id, user.id, "created the board")
    return load_board(connection, board_id, user.id)


@router.get("/{board_id}", response_model=BoardResponse)
def read_board(board_id: str, user: CurrentUser, connection: Connection) -> BoardResponse:
    return load_board(connection, board_id, user.id)


@router.patch("/{board_id}", response_model=BoardResponse)
def update_board(
    board_id: str, request: BoardUpdateRequest, user: CurrentUser, connection: Connection
) -> BoardResponse:
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        if request.title is not None:
            connection.execute("UPDATE boards SET title = ? WHERE id = ?", (request.title, board_id))
            log_activity(connection, board_id, user.id, f"renamed the board to “{request.title}”")
        if request.description is not None:
            connection.execute(
                "UPDATE boards SET description = ? WHERE id = ?", (request.description, board_id)
            )
            log_activity(connection, board_id, user.id, "updated the board description")
    return load_board(connection, board_id, user.id)


@router.delete("/{board_id}", status_code=204)
def delete_board(board_id: str, user: CurrentUser, connection: Connection) -> Response:
    with transaction(connection):
        require_role(connection, board_id, user.id, ("owner",))
        connection.execute("DELETE FROM boards WHERE id = ?", (board_id,))
    return Response(status_code=204)


# ---- Members ----


@router.get("/{board_id}/members", response_model=list[Member])
def list_members(board_id: str, user: CurrentUser, connection: Connection) -> list[Member]:
    require_role(connection, board_id, user.id)
    return load_members(connection, board_id)


@router.post("/{board_id}/members", response_model=list[Member], status_code=201)
def add_member(
    board_id: str, request: MemberAddRequest, user: CurrentUser, connection: Connection
) -> list[Member]:
    with transaction(connection):
        require_role(connection, board_id, user.id, ("owner",))
        invitee = connection.execute(
            "SELECT id, display_name FROM users WHERE username = ?",
            (request.username.strip().lower(),),
        ).fetchone()
        if invitee is None:
            raise HTTPException(status_code=404, detail="No user with that username.")
        if connection.execute(
            "SELECT 1 FROM board_members WHERE board_id = ? AND user_id = ?",
            (board_id, invitee["id"]),
        ).fetchone():
            raise HTTPException(status_code=409, detail="That user already has access.")
        connection.execute(
            "INSERT INTO board_members (board_id, user_id, role, created_at) VALUES (?, ?, ?, ?)",
            (board_id, invitee["id"], request.role, utc_now()),
        )
        log_activity(
            connection, board_id, user.id, f"shared the board with {invitee['display_name']} as {request.role}"
        )
        notify(
            connection,
            invitee["id"],
            user.id,
            board_id,
            f"shared “{board_title(connection, board_id)}” with you as {request.role}",
        )
    return load_members(connection, board_id)


def get_member_row(connection: sqlite3.Connection, board_id: str, member_id: str) -> sqlite3.Row:
    member = connection.execute(
        """
        SELECT users.display_name, board_members.role FROM board_members
        JOIN users ON users.id = board_members.user_id
        WHERE board_members.board_id = ? AND board_members.user_id = ?
        """,
        (board_id, member_id),
    ).fetchone()
    if member is None:
        raise HTTPException(status_code=404, detail="Member not found.")
    if member["role"] == "owner":
        raise HTTPException(status_code=422, detail="The board owner's access cannot be changed.")
    return member


@router.patch("/{board_id}/members/{member_id}", response_model=list[Member])
def update_member(
    board_id: str,
    member_id: str,
    request: MemberUpdateRequest,
    user: CurrentUser,
    connection: Connection,
) -> list[Member]:
    with transaction(connection):
        require_role(connection, board_id, user.id, ("owner",))
        member = get_member_row(connection, board_id, member_id)
        connection.execute(
            "UPDATE board_members SET role = ? WHERE board_id = ? AND user_id = ?",
            (request.role, board_id, member_id),
        )
        log_activity(
            connection, board_id, user.id, f"made {member['display_name']} {request.role}"
        )
        notify(
            connection,
            member_id,
            user.id,
            board_id,
            f"made you {request.role} on “{board_title(connection, board_id)}”",
        )
    return load_members(connection, board_id)


@router.delete("/{board_id}/members/{member_id}", status_code=204)
def remove_member(
    board_id: str, member_id: str, user: CurrentUser, connection: Connection
) -> Response:
    """Owners can remove anyone else; any non-owner can remove themselves (leave)."""
    with transaction(connection):
        if member_id == user.id:
            require_role(connection, board_id, user.id)
        else:
            require_role(connection, board_id, user.id, ("owner",))
        member = get_member_row(connection, board_id, member_id)
        connection.execute(
            "DELETE FROM board_members WHERE board_id = ? AND user_id = ?",
            (board_id, member_id),
        )
        connection.execute(
            """
            UPDATE cards SET assignee_id = NULL
            WHERE assignee_id = ? AND column_id IN (SELECT id FROM columns WHERE board_id = ?)
            """,
            (member_id, board_id),
        )
        message = "left the board" if member_id == user.id else f"removed {member['display_name']}"
        log_activity(connection, board_id, user.id, message)
    return Response(status_code=204)


# ---- Columns ----


@router.post("/{board_id}/columns", response_model=ColumnResponse, status_code=201)
def create_column(
    board_id: str, request: ColumnRequest, user: CurrentUser, connection: Connection
) -> ColumnResponse:
    column_id = f"col-{uuid4().hex}"
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        connection.execute(
            """
            INSERT INTO columns (id, board_id, position, title)
            VALUES (?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM columns WHERE board_id = ?), ?)
            """,
            (column_id, board_id, board_id, request.title),
        )
        log_activity(connection, board_id, user.id, f"added column “{request.title}”")
    return ColumnResponse(id=column_id, title=request.title, cardIds=[])


@router.patch("/{board_id}/columns/{column_id}", response_model=ColumnResponse)
def rename_column(
    board_id: str,
    column_id: str,
    request: ColumnRequest,
    user: CurrentUser,
    connection: Connection,
) -> ColumnResponse:
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        column = get_board_column(connection, board_id, column_id)
        connection.execute(
            "UPDATE columns SET title = ? WHERE id = ?", (request.title, column_id)
        )
        log_activity(
            connection, board_id, user.id, f"renamed column “{column['title']}” to “{request.title}”"
        )
        card_ids = get_card_ids(connection, column_id)
    return ColumnResponse(id=column_id, title=request.title, cardIds=card_ids)


@router.patch("/{board_id}/columns/{column_id}/move", response_model=BoardResponse)
def move_column(
    board_id: str,
    column_id: str,
    request: MoveColumnRequest,
    user: CurrentUser,
    connection: Connection,
) -> BoardResponse:
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        column = get_board_column(connection, board_id, column_id)
        column_ids = [
            row["id"]
            for row in connection.execute(
                "SELECT id FROM columns WHERE board_id = ? ORDER BY position", (board_id,)
            )
        ]
        if request.position >= len(column_ids):
            raise HTTPException(status_code=422, detail="Position must be within the board.")
        column_ids.remove(column_id)
        column_ids.insert(request.position, column_id)
        # Park above the current maximum first so UNIQUE (board_id, position) always holds.
        parked = connection.execute(
            "SELECT MAX(position) + 1 FROM columns WHERE board_id = ?", (board_id,)
        ).fetchone()[0]
        for index, item in enumerate(column_ids):
            connection.execute("UPDATE columns SET position = ? WHERE id = ?", (parked + index, item))
        for index, item in enumerate(column_ids):
            connection.execute("UPDATE columns SET position = ? WHERE id = ?", (index, item))
        log_activity(connection, board_id, user.id, f"moved column “{column['title']}”")
    return load_board(connection, board_id, user.id)


@router.delete("/{board_id}/columns/{column_id}", status_code=204)
def delete_column(
    board_id: str, column_id: str, user: CurrentUser, connection: Connection
) -> Response:
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        column = get_board_column(connection, board_id, column_id)
        remaining = connection.execute(
            "SELECT COUNT(*) FROM columns WHERE board_id = ?", (board_id,)
        ).fetchone()[0]
        if remaining <= 1:
            raise HTTPException(status_code=422, detail="A board needs at least one column.")
        connection.execute("DELETE FROM columns WHERE id = ?", (column_id,))
        log_activity(connection, board_id, user.id, f"deleted column “{column['title']}”")
    return Response(status_code=204)


# ---- Cards ----


@router.post(
    "/{board_id}/columns/{column_id}/cards", response_model=CardResponse, status_code=201
)
def create_card(
    board_id: str,
    column_id: str,
    request: CardCreateRequest,
    user: CurrentUser,
    connection: Connection,
) -> CardResponse:
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        column = get_board_column(connection, board_id, column_id)
        card = insert_card(
            connection,
            board_id,
            column_id,
            request.title,
            request.model_dump(exclude={"title"}),
            actor_id=user.id,
        )
        log_activity(connection, board_id, user.id, f"added “{card.title}” to {column['title']}")
    return card


@router.patch("/{board_id}/cards/{card_id}", response_model=CardResponse)
def update_card(
    board_id: str,
    card_id: str,
    request: CardUpdateRequest,
    user: CurrentUser,
    connection: Connection,
) -> CardResponse:
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        get_board_card(connection, board_id, card_id)
        card = edit_card(
            connection,
            board_id,
            card_id,
            request.model_dump(include=request.model_fields_set),
            actor_id=user.id,
        )
        log_activity(connection, board_id, user.id, f"updated “{card.title}”")
    return card


@router.delete("/{board_id}/cards/{card_id}", status_code=204)
def delete_card(
    board_id: str, card_id: str, user: CurrentUser, connection: Connection
) -> Response:
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        card = get_board_card(connection, board_id, card_id)
        remove_card(connection, card_id, card["column_id"])
        log_activity(connection, board_id, user.id, f"deleted “{card['title']}”")
    return Response(status_code=204)


@router.patch("/{board_id}/cards/{card_id}/move", response_model=BoardResponse)
def move_card(
    board_id: str,
    card_id: str,
    request: MoveCardRequest,
    user: CurrentUser,
    connection: Connection,
) -> BoardResponse:
    with transaction(connection):
        require_role(connection, board_id, user.id, EDITORS)
        card = get_board_card(connection, board_id, card_id)
        target = get_board_column(connection, board_id, request.column_id)
        relocate_card(
            connection, card_id, card["column_id"], target["id"], request.position, user.id
        )
        if card["column_id"] != target["id"]:
            log_activity(connection, board_id, user.id, f"moved “{card['title']}” to {target['title']}")
    return load_board(connection, board_id, user.id)


# ---- Comments ----


def load_comments(connection: sqlite3.Connection, where: str, value: str) -> list[CommentResponse]:
    rows = connection.execute(
        f"""
        SELECT comments.id, comments.card_id, comments.body, comments.created_at,
               users.id AS user_id, users.username, users.display_name
        FROM comments JOIN users ON users.id = comments.user_id
        WHERE {where} = ? ORDER BY comments.created_at, comments.rowid
        """,
        (value,),
    ).fetchall()
    return [
        CommentResponse(
            id=row["id"],
            card_id=row["card_id"],
            body=row["body"],
            created_at=row["created_at"],
            author=User(id=row["user_id"], username=row["username"], display_name=row["display_name"]),
        )
        for row in rows
    ]


@router.get("/{board_id}/cards/{card_id}/comments", response_model=list[CommentResponse])
def list_comments(
    board_id: str, card_id: str, user: CurrentUser, connection: Connection
) -> list[CommentResponse]:
    require_role(connection, board_id, user.id)
    get_board_card(connection, board_id, card_id)
    return load_comments(connection, "comments.card_id", card_id)


@router.post(
    "/{board_id}/cards/{card_id}/comments", response_model=CommentResponse, status_code=201
)
def add_comment(
    board_id: str,
    card_id: str,
    request: CommentRequest,
    user: CurrentUser,
    connection: Connection,
) -> CommentResponse:
    """Every member, including viewers, can comment."""
    comment_id = f"comment-{uuid4().hex}"
    with transaction(connection):
        require_role(connection, board_id, user.id)
        card = get_board_card(connection, board_id, card_id)
        connection.execute(
            "INSERT INTO comments (id, card_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)",
            (comment_id, card_id, user.id, request.body, utc_now()),
        )
        log_activity(connection, board_id, user.id, f"commented on “{card['title']}”")
        assignee = connection.execute(
            "SELECT assignee_id FROM cards WHERE id = ?", (card_id,)
        ).fetchone()[0]
        notify(connection, assignee, user.id, board_id, f"commented on “{card['title']}”", card_id)
    return load_comments(connection, "comments.id", comment_id)[0]


@router.delete("/{board_id}/cards/{card_id}/comments/{comment_id}", status_code=204)
def delete_comment(
    board_id: str,
    card_id: str,
    comment_id: str,
    user: CurrentUser,
    connection: Connection,
) -> Response:
    """Authors can delete their own comments; owners can delete any."""
    with transaction(connection):
        role = require_role(connection, board_id, user.id)
        get_board_card(connection, board_id, card_id)
        comment = connection.execute(
            "SELECT user_id FROM comments WHERE id = ? AND card_id = ?", (comment_id, card_id)
        ).fetchone()
        if comment is None:
            raise HTTPException(status_code=404, detail="Comment not found.")
        if comment["user_id"] != user.id and role != "owner":
            raise HTTPException(status_code=403, detail="You can only delete your own comments.")
        connection.execute("DELETE FROM comments WHERE id = ?", (comment_id,))
    return Response(status_code=204)


# ---- Activity ----


@router.get("/{board_id}/activity", response_model=list[ActivityResponse])
def list_activity(
    board_id: str,
    user: CurrentUser,
    connection: Connection,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[ActivityResponse]:
    require_role(connection, board_id, user.id)
    rows = connection.execute(
        """
        SELECT activity.id, activity.message, activity.created_at,
               users.id AS user_id, users.username, users.display_name
        FROM activity LEFT JOIN users ON users.id = activity.user_id
        WHERE activity.board_id = ? ORDER BY activity.id DESC LIMIT ?
        """,
        (board_id, limit),
    ).fetchall()
    return [
        ActivityResponse(
            id=row["id"],
            message=row["message"],
            created_at=row["created_at"],
            user=User(id=row["user_id"], username=row["username"], display_name=row["display_name"])
            if row["user_id"]
            else None,
        )
        for row in rows
    ]


# ---- Cross-board views ----


@me_router.get("/cards", response_model=list[AssignedCard])
def my_cards(user: CurrentUser, connection: Connection) -> list[AssignedCard]:
    """Open cards assigned to the user on boards they can access.

    A card counts as open unless it sits in its board's last column (Done).
    Ordered by due date (undated last), then priority, then title.
    """
    rows = connection.execute(
        """
        SELECT cards.*,
               (SELECT COUNT(*) FROM comments WHERE comments.card_id = cards.id) AS comment_count,
               columns.title AS column_title, boards.id AS board_id, boards.title AS board_title
        FROM cards
        JOIN columns ON columns.id = cards.column_id
        JOIN boards ON boards.id = columns.board_id
        JOIN board_members ON board_members.board_id = boards.id AND board_members.user_id = ?
        WHERE cards.assignee_id = ?
          AND columns.position < (SELECT MAX(position) FROM columns AS last WHERE last.board_id = boards.id)
        ORDER BY cards.due_date IS NULL, cards.due_date,
                 CASE cards.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2
                                     WHEN 'low' THEN 3 ELSE 4 END,
                 cards.title
        """,
        (user.id, user.id),
    ).fetchall()
    return [
        AssignedCard(
            card=row_to_card(row),
            board_id=row["board_id"],
            board_title=row["board_title"],
            column_id=row["column_id"],
            column_title=row["column_title"],
        )
        for row in rows
    ]


@me_router.get("/notifications", response_model=NotificationsResponse)
def my_notifications(
    user: CurrentUser,
    connection: Connection,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> NotificationsResponse:
    """Latest notifications on boards the user can still access, newest first."""
    # Only notifications for boards the user can still open.
    accessible = """
        FROM notifications AS n
        JOIN board_members AS m ON m.board_id = n.board_id AND m.user_id = n.user_id
    """
    rows = connection.execute(
        f"""
        SELECT n.*, actor.username, actor.display_name
        {accessible}
        LEFT JOIN users AS actor ON actor.id = n.actor_id
        WHERE n.user_id = ? ORDER BY n.id DESC LIMIT ?
        """,
        (user.id, limit),
    ).fetchall()
    unread = connection.execute(
        f"SELECT COUNT(*) {accessible} WHERE n.user_id = ? AND n.read_at IS NULL", (user.id,)
    ).fetchone()[0]
    return NotificationsResponse(
        unread=unread,
        items=[
            NotificationResponse(
                id=row["id"],
                actor=User(id=row["actor_id"], username=row["username"], display_name=row["display_name"])
                if row["actor_id"]
                else None,
                board_id=row["board_id"],
                card_id=row["card_id"],
                message=row["message"],
                created_at=row["created_at"],
                read=row["read_at"] is not None,
            )
            for row in rows
        ],
    )


@me_router.post("/notifications/read", status_code=204)
def mark_notifications_read(
    request: MarkReadRequest, user: CurrentUser, connection: Connection
) -> Response:
    """Mark the given notifications (or all of them, if ids is omitted) as read."""
    with transaction(connection):
        if request.ids is None:
            connection.execute(
                "UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL",
                (utc_now(), user.id),
            )
        else:
            connection.execute(
                """
                UPDATE notifications SET read_at = ?
                WHERE user_id = ? AND read_at IS NULL AND id IN (SELECT value FROM json_each(?))
                """,
                (utc_now(), user.id, json.dumps(request.ids)),
            )
    return Response(status_code=204)

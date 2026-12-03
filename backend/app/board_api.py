from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.database import connect_database, transaction, utc_now

router = APIRouter(prefix="/api/users/{user_id}/board", tags=["board"])


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ColumnResponse(BaseModel):
    id: str
    title: str
    cardIds: list[str]


class CardResponse(BaseModel):
    id: str
    title: str
    details: str


class BoardResponse(BaseModel):
    id: str
    title: str
    columns: list[ColumnResponse]
    cards: dict[str, CardResponse]


class ColumnRenameRequest(RequestModel):
    title: str

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Column title cannot be blank.")
        return value


class CardCreateRequest(RequestModel):
    title: str
    details: str = ""

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Card title cannot be blank.")
        return value


class CardUpdateRequest(RequestModel):
    title: str | None = None
    details: str | None = None

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str | None) -> str | None:
        if value is None:
            return value
        value = value.strip()
        if not value:
            raise ValueError("Card title cannot be blank.")
        return value

    @model_validator(mode="after")
    def require_an_update(self) -> CardUpdateRequest:
        if self.title is None and self.details is None:
            raise ValueError("Provide a title or details update.")
        return self


class MoveCardRequest(RequestModel):
    column_id: str
    position: int | None = Field(default=None, ge=0)


def get_connection() -> Iterator[sqlite3.Connection]:
    connection = connect_database()
    try:
        yield connection
    finally:
        connection.close()


def get_user_board(
    connection: sqlite3.Connection, user_id: str
) -> sqlite3.Row:
    board = connection.execute(
        "SELECT id, title FROM boards WHERE user_id = ?", (user_id,)
    ).fetchone()
    if board is None:
        raise HTTPException(status_code=404, detail="Board not found.")
    return board


def get_user_column(
    connection: sqlite3.Connection, user_id: str, column_id: str
) -> sqlite3.Row:
    column = connection.execute(
        """
        SELECT columns.id, columns.board_id
        FROM columns
        JOIN boards ON boards.id = columns.board_id
        WHERE columns.id = ? AND boards.user_id = ?
        """,
        (column_id, user_id),
    ).fetchone()
    if column is None:
        raise HTTPException(status_code=404, detail="Column not found.")
    return column


def get_user_card(
    connection: sqlite3.Connection, user_id: str, card_id: str
) -> sqlite3.Row:
    card = connection.execute(
        """
        SELECT cards.id, cards.column_id, boards.id AS board_id
        FROM cards
        JOIN columns ON columns.id = cards.column_id
        JOIN boards ON boards.id = columns.board_id
        WHERE cards.id = ? AND boards.user_id = ?
        """,
        (card_id, user_id),
    ).fetchone()
    if card is None:
        raise HTTPException(status_code=404, detail="Card not found.")
    return card


def load_board(connection: sqlite3.Connection, user_id: str) -> BoardResponse:
    board = get_user_board(connection, user_id)
    column_rows = connection.execute(
        "SELECT id, title FROM columns WHERE board_id = ? ORDER BY position",
        (board["id"],),
    ).fetchall()
    card_rows = connection.execute(
        """
        SELECT cards.id, cards.column_id, cards.title, cards.details
        FROM cards
        JOIN columns ON columns.id = cards.column_id
        WHERE columns.board_id = ?
        ORDER BY columns.position, cards.position
        """,
        (board["id"],),
    ).fetchall()

    card_ids_by_column = {column["id"]: [] for column in column_rows}
    cards = {}
    for card in card_rows:
        card_ids_by_column[card["column_id"]].append(card["id"])
        cards[card["id"]] = CardResponse(
            id=card["id"], title=card["title"], details=card["details"]
        )

    return BoardResponse(
        id=board["id"],
        title=board["title"],
        columns=[
            ColumnResponse(
                id=column["id"],
                title=column["title"],
                cardIds=card_ids_by_column[column["id"]],
            )
            for column in column_rows
        ],
        cards=cards,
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
    now = utc_now()
    for index, card_id in enumerate(card_ids):
        connection.execute(
            "UPDATE cards SET column_id = ?, position = ?, updated_at = ? WHERE id = ?",
            (column_id, parked + index, now, card_id),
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


def touch_board(connection: sqlite3.Connection, board_id: str) -> None:
    connection.execute(
        "UPDATE boards SET updated_at = ? WHERE id = ?", (utc_now(), board_id)
    )


def insert_card(
    connection: sqlite3.Connection,
    column_id: str,
    title: str,
    details: str,
    position: int | None = None,
) -> CardResponse:
    card_ids = get_card_ids(connection, column_id)
    position = check_position(position, card_ids)
    card_id = f"card-{uuid4().hex}"
    details = details.strip()
    now = utc_now()
    connection.execute(
        """
        INSERT INTO cards (id, column_id, position, title, details, created_at, updated_at)
        VALUES (?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM cards WHERE column_id = ?), ?, ?, ?, ?)
        """,
        (card_id, column_id, column_id, title, details, now, now),
    )
    card_ids.insert(position, card_id)
    save_order(connection, column_id, card_ids)
    return CardResponse(id=card_id, title=title, details=details)


def edit_card(
    connection: sqlite3.Connection,
    card_id: str,
    title: str | None,
    details: str | None,
) -> CardResponse:
    card = connection.execute(
        "SELECT title, details FROM cards WHERE id = ?", (card_id,)
    ).fetchone()
    title = title if title is not None else card["title"]
    details = details.strip() if details is not None else card["details"]
    connection.execute(
        "UPDATE cards SET title = ?, details = ?, updated_at = ? WHERE id = ?",
        (title, details, utc_now(), card_id),
    )
    return CardResponse(id=card_id, title=title, details=details)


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


@router.get("", response_model=BoardResponse)
def read_board(
    user_id: str, connection: sqlite3.Connection = Depends(get_connection)
) -> BoardResponse:
    return load_board(connection, user_id)


@router.patch("/columns/{column_id}", response_model=ColumnResponse)
def rename_column(
    user_id: str,
    column_id: str,
    request: ColumnRenameRequest,
    connection: sqlite3.Connection = Depends(get_connection),
) -> ColumnResponse:
    with transaction(connection):
        column = get_user_column(connection, user_id, column_id)
        connection.execute(
            "UPDATE columns SET title = ? WHERE id = ?",
            (request.title, column_id),
        )
        touch_board(connection, column["board_id"])
        card_ids = get_card_ids(connection, column_id)
    return ColumnResponse(id=column["id"], title=request.title, cardIds=card_ids)


@router.post(
    "/columns/{column_id}/cards", response_model=CardResponse, status_code=201
)
def create_card(
    user_id: str,
    column_id: str,
    request: CardCreateRequest,
    connection: sqlite3.Connection = Depends(get_connection),
) -> CardResponse:
    with transaction(connection):
        column = get_user_column(connection, user_id, column_id)
        card = insert_card(connection, column_id, request.title, request.details)
        touch_board(connection, column["board_id"])
    return card


@router.patch("/cards/{card_id}", response_model=CardResponse)
def update_card(
    user_id: str,
    card_id: str,
    request: CardUpdateRequest,
    connection: sqlite3.Connection = Depends(get_connection),
) -> CardResponse:
    with transaction(connection):
        record = get_user_card(connection, user_id, card_id)
        card = edit_card(connection, card_id, request.title, request.details)
        touch_board(connection, record["board_id"])
    return card


@router.delete("/cards/{card_id}", status_code=204)
def delete_card(
    user_id: str,
    card_id: str,
    connection: sqlite3.Connection = Depends(get_connection),
) -> Response:
    with transaction(connection):
        card = get_user_card(connection, user_id, card_id)
        remove_card(connection, card_id, card["column_id"])
        touch_board(connection, card["board_id"])
    return Response(status_code=204)


@router.patch("/cards/{card_id}/move", response_model=BoardResponse)
def move_card(
    user_id: str,
    card_id: str,
    request: MoveCardRequest,
    connection: sqlite3.Connection = Depends(get_connection),
) -> BoardResponse:
    with transaction(connection):
        card = get_user_card(connection, user_id, card_id)
        target_column = get_user_column(connection, user_id, request.column_id)
        relocate_card(
            connection,
            card_id,
            card["column_id"],
            target_column["id"],
            request.position,
        )
        touch_board(connection, card["board_id"])
    return load_board(connection, user_id)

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
        SELECT cards.id, cards.column_id, cards.position, boards.id AS board_id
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


def get_card_ids(connection: sqlite3.Connection, column_id: str) -> list[str]:
    rows = connection.execute(
        "SELECT id FROM cards WHERE column_id = ? ORDER BY position",
        (column_id,),
    ).fetchall()
    return [row["id"] for row in rows]


def reindex_cards(
    connection: sqlite3.Connection, column_id: str, card_ids: list[str]
) -> None:
    max_position = connection.execute(
        "SELECT COALESCE(MAX(position), -1) FROM cards WHERE column_id = ?",
        (column_id,),
    ).fetchone()[0]
    temporary_position = max_position + len(card_ids) + 1
    updated_at = utc_now()
    for index, card_id in enumerate(card_ids):
        connection.execute(
            "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
            (temporary_position + index, updated_at, card_id),
        )
    for index, card_id in enumerate(card_ids):
        connection.execute(
            "UPDATE cards SET position = ? WHERE id = ?",
            (index, card_id),
        )


@router.get("", response_model=BoardResponse)
def read_board(
    user_id: str, connection: sqlite3.Connection = Depends(get_connection)
) -> BoardResponse:
    board = get_user_board(connection, user_id)
    column_rows = connection.execute(
        """
        SELECT id, title
        FROM columns
        WHERE board_id = ?
        ORDER BY position
        """,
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
        connection.execute(
            "UPDATE boards SET updated_at = ? WHERE id = ?",
            (utc_now(), column["board_id"]),
        )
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
    card_id = f"card-{uuid4().hex}"
    now = utc_now()
    details = request.details.strip() or "No details yet."

    with transaction(connection):
        column = get_user_column(connection, user_id, column_id)
        position = connection.execute(
            "SELECT COALESCE(MAX(position) + 1, 0) FROM cards WHERE column_id = ?",
            (column_id,),
        ).fetchone()[0]
        connection.execute(
            """
            INSERT INTO cards (
                id, column_id, position, title, details, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (card_id, column_id, position, request.title, details, now, now),
        )
        connection.execute(
            "UPDATE boards SET updated_at = ? WHERE id = ?",
            (now, column["board_id"]),
        )
    return CardResponse(id=card_id, title=request.title, details=details)


@router.patch("/cards/{card_id}", response_model=CardResponse)
def update_card(
    user_id: str,
    card_id: str,
    request: CardUpdateRequest,
    connection: sqlite3.Connection = Depends(get_connection),
) -> CardResponse:
    with transaction(connection):
        card_record = get_user_card(connection, user_id, card_id)
        card = connection.execute(
            "SELECT title, details FROM cards WHERE id = ?", (card_id,)
        ).fetchone()
        title = request.title if request.title is not None else card["title"]
        details = (
            request.details.strip()
            if request.details is not None
            else card["details"]
        )
        updated_at = utc_now()
        connection.execute(
            """
            UPDATE cards
            SET title = ?, details = ?, updated_at = ?
            WHERE id = ?
            """,
            (title, details, updated_at, card_id),
        )
        connection.execute(
            "UPDATE boards SET updated_at = ? WHERE id = ?",
            (updated_at, card_record["board_id"]),
        )
    return CardResponse(id=card_id, title=title, details=details)


@router.delete("/cards/{card_id}", status_code=204)
def delete_card(
    user_id: str,
    card_id: str,
    connection: sqlite3.Connection = Depends(get_connection),
) -> Response:
    with transaction(connection):
        card = get_user_card(connection, user_id, card_id)
        connection.execute("DELETE FROM cards WHERE id = ?", (card_id,))
        card_ids = get_card_ids(connection, card["column_id"])
        reindex_cards(connection, card["column_id"], card_ids)
        connection.execute(
            "UPDATE boards SET updated_at = ? WHERE id = ?",
            (utc_now(), card["board_id"]),
        )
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
        source_column_id = card["column_id"]
        source_ids = get_card_ids(connection, source_column_id)
        source_ids.remove(card_id)

        if source_column_id == target_column["id"]:
            destination_ids = source_ids
        else:
            destination_ids = get_card_ids(connection, target_column["id"])

        position = (
            len(destination_ids) if request.position is None else request.position
        )
        if position > len(destination_ids):
            raise HTTPException(
                status_code=422,
                detail="Position must be within the destination column.",
            )
        destination_ids.insert(position, card_id)

        if source_column_id == target_column["id"]:
            reindex_cards(connection, source_column_id, destination_ids)
        else:
            max_position = connection.execute(
                """
                SELECT COALESCE(MAX(position), -1)
                FROM cards
                WHERE column_id IN (?, ?)
                """,
                (source_column_id, target_column["id"]),
            ).fetchone()[0]
            temporary_position = (
                max_position + len(source_ids) + len(destination_ids) + 1
            )
            updated_at = utc_now()
            for index, source_id in enumerate(source_ids):
                connection.execute(
                    "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                    (temporary_position + index, updated_at, source_id),
                )
            for index, destination_id in enumerate(destination_ids):
                if destination_id == card_id:
                    continue
                connection.execute(
                    "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                    (
                        temporary_position + len(source_ids) + index,
                        updated_at,
                        destination_id,
                    ),
                )

            connection.execute(
                """
                UPDATE cards
                SET column_id = ?, position = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    target_column["id"],
                    temporary_position + len(source_ids) + len(destination_ids),
                    updated_at,
                    card_id,
                ),
            )
            for index, source_id in enumerate(source_ids):
                connection.execute(
                    "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                    (index, updated_at, source_id),
                )
            for index, destination_id in enumerate(destination_ids):
                connection.execute(
                    "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                    (index, updated_at, destination_id),
                )
        connection.execute(
            "UPDATE boards SET updated_at = ? WHERE id = ?",
            (utc_now(), target_column["board_id"]),
        )

    return read_board(user_id, connection)

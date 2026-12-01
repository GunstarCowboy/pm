import os
import json
from pathlib import Path
from uuid import uuid4
from typing import Literal

from anthropic import AnthropicError, AsyncAnthropic
from dotenv import load_dotenv
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.database import connect_database, transaction, utc_now


ANTHROPIC_MODEL = "claude-sonnet-5-5"

load_dotenv(Path(__file__).resolve().parents[2] / ".env")


class StructuredModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CreateCardAction(StructuredModel):
    action: Literal["create"]
    column_id: str = Field(min_length=1)
    title: str = Field(min_length=1)
    details: str = ""
    position: int | None = None

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Card title cannot be blank.")
        return value

    @field_validator("position")
    @classmethod
    def position_must_not_be_negative(cls, value: int | None) -> int | None:
        if value is not None and value < 0:
            raise ValueError("Position cannot be negative.")
        return value


class EditCardAction(StructuredModel):
    action: Literal["edit"]
    card_id: str = Field(min_length=1)
    title: str | None = Field(default=None, min_length=1)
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
    def require_edit(self):
        if self.title is None and self.details is None:
            raise ValueError("Provide a title or details update.")
        return self


class MoveCardAction(StructuredModel):
    action: Literal["move"]
    card_id: str = Field(min_length=1)
    column_id: str = Field(min_length=1)
    position: int | None = None

    @field_validator("position")
    @classmethod
    def position_must_not_be_negative(cls, value: int | None) -> int | None:
        if value is not None and value < 0:
            raise ValueError("Position cannot be negative.")
        return value


class DeleteCardAction(StructuredModel):
    action: Literal["delete"]
    card_id: str = Field(min_length=1)


BoardAction = CreateCardAction | EditCardAction | MoveCardAction | DeleteCardAction


class BoardUpdate(StructuredModel):
    operations: list[BoardAction] = Field(default_factory=list)


class AIResponse(StructuredModel):
    response: str = Field(min_length=1)
    board_update: BoardUpdate | None = None


class ChatRequest(StructuredModel):
    question: str = Field(min_length=1)

    @field_validator("question")
    @classmethod
    def question_must_not_be_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Question cannot be blank.")
        return value


AI_OUTPUT_SCHEMA = AIResponse.model_json_schema()


def get_board(connection, user_id: str) -> dict:
    board = connection.execute(
        "SELECT id, title FROM boards WHERE user_id = ?", (user_id,)
    ).fetchone()
    if board is None:
        raise HTTPException(status_code=404, detail="Board not found.")
    columns = connection.execute(
        "SELECT id, title FROM columns WHERE board_id = ? ORDER BY position",
        (board["id"],),
    ).fetchall()
    cards = connection.execute(
        """
        SELECT cards.id, cards.column_id, cards.position, cards.title, cards.details
        FROM cards
        JOIN columns ON columns.id = cards.column_id
        WHERE columns.board_id = ?
        ORDER BY columns.position, cards.position
        """,
        (board["id"],),
    ).fetchall()
    ids_by_column = {column["id"]: [] for column in columns}
    card_map = {}
    for card in cards:
        ids_by_column[card["column_id"]].append(card["id"])
        card_map[card["id"]] = {
            "id": card["id"],
            "title": card["title"],
            "details": card["details"],
        }
    return {
        "id": board["id"],
        "title": board["title"],
        "columns": [
            {"id": column["id"], "title": column["title"], "cardIds": ids_by_column[column["id"]]}
            for column in columns
        ],
        "cards": card_map,
    }


def get_conversation(connection, board_id: str) -> str:
    conversation = connection.execute(
        "SELECT id FROM conversations WHERE board_id = ? ORDER BY created_at LIMIT 1",
        (board_id,),
    ).fetchone()
    if conversation:
        return conversation["id"]
    conversation_id = f"conversation-{uuid4().hex}"
    now = utc_now()
    connection.execute(
        "INSERT INTO conversations (id, board_id, created_at, updated_at) VALUES (?, ?, ?, ?)",
        (conversation_id, board_id, now, now),
    )
    return conversation_id


def get_existing_conversation(connection, board_id: str) -> str | None:
    conversation = connection.execute(
        "SELECT id FROM conversations WHERE board_id = ? ORDER BY created_at LIMIT 1",
        (board_id,),
    ).fetchone()
    return conversation["id"] if conversation else None


def get_history(connection, conversation_id: str) -> list[dict[str, str]]:
    rows = connection.execute(
        """
        SELECT role, content FROM messages
        WHERE conversation_id = ?
        ORDER BY position DESC LIMIT 20
        """,
        (conversation_id,),
    ).fetchall()
    return [{"role": row["role"], "content": row["content"]} for row in reversed(rows)]


def append_messages(connection, conversation_id: str, question: str, answer: str) -> None:
    position = connection.execute(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM messages WHERE conversation_id = ?",
        (conversation_id,),
    ).fetchone()[0]
    now = utc_now()
    connection.executemany(
        """
        INSERT INTO messages (id, conversation_id, position, role, content, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        [
            (f"message-{uuid4().hex}", conversation_id, position, "user", question, now),
            (f"message-{uuid4().hex}", conversation_id, position + 1, "assistant", answer, now),
        ],
    )
    connection.execute(
        "UPDATE conversations SET updated_at = ? WHERE id = ?",
        (now, conversation_id),
    )


def extract_text(message) -> str:
    return "".join(
        block.text
        for block in message.content
        if getattr(block, "type", None) == "text"
    ).strip()


def parse_ai_response(message) -> AIResponse:
    text = extract_text(message)
    if not text:
        raise HTTPException(status_code=502, detail="Anthropic returned an empty response")
    try:
        return AIResponse.model_validate(json.loads(text))
    except (json.JSONDecodeError, ValueError):
        raise HTTPException(
            status_code=502,
            detail="Anthropic returned malformed structured output",
        ) from None


def reindex_cards(connection, column_id: str) -> None:
    card_ids = [
        row["id"]
        for row in connection.execute(
            "SELECT id FROM cards WHERE column_id = ? ORDER BY position",
            (column_id,),
        ).fetchall()
    ]
    now = utc_now()
    temporary = len(card_ids) + 100
    for index, card_id in enumerate(card_ids):
        connection.execute(
            "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
            (temporary + index, now, card_id),
        )
    for index, card_id in enumerate(card_ids):
        connection.execute(
            "UPDATE cards SET position = ? WHERE id = ?",
            (index, card_id),
        )


def validate_card(connection, board_id: str, card_id: str) -> dict:
    card = connection.execute(
        """
        SELECT cards.id, cards.column_id
        FROM cards
        JOIN columns ON columns.id = cards.column_id
        WHERE cards.id = ? AND columns.board_id = ?
        """,
        (card_id, board_id),
    ).fetchone()
    if card is None:
        raise HTTPException(status_code=422, detail="Invalid card reference.")
    return dict(card)


def validate_column(connection, board_id: str, column_id: str) -> None:
    column = connection.execute(
        "SELECT id FROM columns WHERE id = ? AND board_id = ?",
        (column_id, board_id),
    ).fetchone()
    if column is None:
        raise HTTPException(status_code=422, detail="Invalid column reference.")


def apply_board_update(connection, board_id: str, update: BoardUpdate) -> None:
    if len(update.operations) > 20:
        raise HTTPException(
            status_code=422,
            detail="Board update exceeds the 20-operation limit.",
        )
    for operation in update.operations:
        if isinstance(operation, CreateCardAction):
            validate_column(connection, board_id, operation.column_id)
            card_ids = [
                row["id"]
                for row in connection.execute(
                    "SELECT id FROM cards WHERE column_id = ? ORDER BY position",
                    (operation.column_id,),
                ).fetchall()
            ]
            position = len(card_ids) if operation.position is None else operation.position
            if position > len(card_ids):
                raise HTTPException(status_code=422, detail="Invalid card position.")
            new_card_id = f"card-{uuid4().hex}"
            now = utc_now()
            for index, card_id in enumerate(card_ids):
                connection.execute(
                    "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                    (len(card_ids) + 100 + index, now, card_id),
                )
            connection.execute(
                """
                INSERT INTO cards (
                    id, column_id, position, title, details, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    new_card_id,
                    operation.column_id,
                    position,
                    operation.title.strip(),
                    operation.details.strip() or "No details yet.",
                    now,
                    now,
                ),
            )
            final_ids = card_ids.copy()
            final_ids.insert(position, new_card_id)
            for index, card_id in enumerate(final_ids):
                connection.execute(
                    "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                    (index, now, card_id),
                )

        elif isinstance(operation, EditCardAction):
            validate_card(connection, board_id, operation.card_id)
            existing = connection.execute(
                "SELECT title, details FROM cards WHERE id = ?",
                (operation.card_id,),
            ).fetchone()
            title = operation.title.strip() if operation.title is not None else existing["title"]
            details = operation.details.strip() if operation.details is not None else existing["details"]
            connection.execute(
                "UPDATE cards SET title = ?, details = ?, updated_at = ? WHERE id = ?",
                (title, details, utc_now(), operation.card_id),
            )

        elif isinstance(operation, MoveCardAction):
            card = validate_card(connection, board_id, operation.card_id)
            validate_column(connection, board_id, operation.column_id)
            source_ids = [
                row["id"] for row in connection.execute(
                    "SELECT id FROM cards WHERE column_id = ? ORDER BY position",
                    (card["column_id"],),
                ).fetchall()
            ]
            source_ids.remove(operation.card_id)
            destination_ids = (
                source_ids
                if card["column_id"] == operation.column_id
                else [
                    row["id"] for row in connection.execute(
                        "SELECT id FROM cards WHERE column_id = ? ORDER BY position",
                        (operation.column_id,),
                    ).fetchall()
                ]
            )
            position = len(destination_ids) if operation.position is None else operation.position
            if position > len(destination_ids):
                raise HTTPException(status_code=422, detail="Invalid card position.")
            destination_ids.insert(position, operation.card_id)
            now = utc_now()
            if card["column_id"] != operation.column_id:
                temporary = len(source_ids) + len(destination_ids) + 100
                for index, card_id in enumerate(source_ids):
                    connection.execute(
                        "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                        (temporary + index, now, card_id),
                    )
                for index, card_id in enumerate(destination_ids):
                    if card_id != operation.card_id:
                        connection.execute(
                            "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                            (temporary + len(source_ids) + index, now, card_id),
                        )
                connection.execute(
                    "UPDATE cards SET column_id = ?, position = ?, updated_at = ? WHERE id = ?",
                    (operation.column_id, temporary + len(source_ids) + len(destination_ids), now, operation.card_id),
                )
                for index, card_id in enumerate(destination_ids):
                    if card_id == operation.card_id:
                        connection.execute(
                            "UPDATE cards SET column_id = ?, position = ?, updated_at = ? WHERE id = ?",
                            (operation.column_id, index, now, card_id),
                        )
                    else:
                        connection.execute(
                            "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                            (index, now, card_id),
                        )
                for index, card_id in enumerate(source_ids):
                    connection.execute(
                        "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                        (index, now, card_id),
                    )
            else:
                now = utc_now()
                temporary = len(destination_ids) + 100
                for index, card_id in enumerate(destination_ids):
                    connection.execute(
                        "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                        (temporary + index, now, card_id),
                    )
                for index, card_id in enumerate(destination_ids):
                    connection.execute(
                        "UPDATE cards SET position = ?, updated_at = ? WHERE id = ?",
                        (index, now, card_id),
                    )

        elif isinstance(operation, DeleteCardAction):
            card = validate_card(connection, board_id, operation.card_id)
            connection.execute("DELETE FROM cards WHERE id = ?", (operation.card_id,))
            reindex_cards(connection, card["column_id"])

    connection.execute(
        "UPDATE boards SET updated_at = ? WHERE id = ?",
        (utc_now(), board_id),
    )


async def chat_with_board(user_id: str, request: ChatRequest) -> dict:
    api_key = os.getenv("ANTHROPIC_API_KEY")
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="ANTHROPIC_API_KEY is not configured",
        )

    connection = connect_database()
    try:
        board = get_board(connection, user_id)
        if not board:
            raise HTTPException(status_code=404, detail="Board not found.")
        existing_conversation_id = get_existing_conversation(connection, board["id"])
        history = (
            get_history(connection, existing_conversation_id)
            if existing_conversation_id
            else []
        )

        system = (
            "You manage a Kanban board. Return only JSON matching the requested schema. "
            "Use only the board's current column and card IDs. Do not invent references. "
            "For ordinary questions, return board_update as null."
        )
        messages = [
            *history,
            {"role": "user", "content": request.question},
        ]
        try:
            client = AsyncAnthropic(api_key=api_key)
            message = await client.messages.create(
                model=ANTHROPIC_MODEL,
                max_tokens=2048,
                system=(
                    f"{system}\nCurrent board JSON:\n"
                    f"{json.dumps(board, ensure_ascii=False)}"
                ),
                messages=messages,
                output_config={
                    "format": {
                        "type": "json_schema",
                        "schema": AI_OUTPUT_SCHEMA,
                    }
                },
            )
        except AnthropicError:
            raise HTTPException(
                status_code=502,
                detail="Anthropic request failed",
            ) from None

        parsed = parse_ai_response(message)
        with transaction(connection):
            conversation_id = get_conversation(connection, board["id"])
            if parsed.board_update is not None:
                apply_board_update(connection, board["id"], parsed.board_update)
            append_messages(
                connection,
                conversation_id,
                request.question,
                parsed.response,
            )
        return {
            "response": parsed.response,
            "board": get_board(connection, user_id),
        }
    finally:
        connection.close()


async def check_anthropic_connectivity() -> str:
    api_key = os.getenv("ANTHROPIC_API_KEY")
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="ANTHROPIC_API_KEY is not configured",
        )

    try:
        client = AsyncAnthropic(api_key=api_key)
        message = await client.messages.create(
            model=ANTHROPIC_MODEL,
            max_tokens=32,
            messages=[
                {
                    "role": "user",
                    "content": "What is 2+2? Reply with only the number.",
                }
            ],
        )
    except AnthropicError:
        raise HTTPException(
            status_code=502,
            detail="Anthropic connectivity check failed",
        ) from None

    answer = "".join(
        block.text
        for block in message.content
        if getattr(block, "type", None) == "text"
    ).strip()
    if not answer:
        raise HTTPException(
            status_code=502,
            detail="Anthropic returned an empty response",
        )
    return answer

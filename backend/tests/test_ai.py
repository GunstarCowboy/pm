import os
from types import SimpleNamespace

import pytest
from anthropic import AnthropicError
from fastapi import HTTPException

from app.ai import (
    ANTHROPIC_MODEL,
    AIResponse,
    BoardUpdate,
    CreateCardAction,
    DeleteCardAction,
    EditCardAction,
    MoveCardAction,
    apply_board_update,
    append_messages,
    check_anthropic_connectivity,
    get_conversation,
    get_history,
    parse_ai_response,
    chat_with_board,
    ChatRequest,
)
from app.database import connect_database, initialize_database, transaction


class MockMessages:
    def __init__(self, response):
        self.response = response

    async def create(self, **kwargs):
        assert kwargs["model"] == ANTHROPIC_MODEL
        assert kwargs["max_tokens"] == 32
        assert kwargs["messages"][0]["content"].startswith("What is 2+2?")
        return self.response


class MockAnthropic:
    def __init__(self, api_key, response):
        assert api_key
        self.messages = MockMessages(response)


def test_structured_output_models_validate_and_reject_malformed():
    response = AIResponse.model_validate({
        "response": "Created it",
        "board_update": {
            "operations": [
                {
                    "action": "create",
                    "column_id": "col-backlog",
                    "title": "New item",
                    "details": "Notes",
                    "position": 0,
                },
                {
                    "action": "move",
                    "card_id": "card-1",
                    "column_id": "col-review",
                    "position": 0,
                },
            ]
        },
    })
    assert response.response == "Created it"
    assert len(response.board_update.operations) == 2

    with pytest.raises(Exception):
        AIResponse.model_validate({
            "response": "Bad",
            "board_update": {
                "operations": [{"action": "edit", "card_id": "card-1"}]
            },
        })


def test_parse_ai_response_rejects_malformed_json():
    message = SimpleNamespace(
        content=[SimpleNamespace(type="text", text="{not json")]
    )
    with pytest.raises(HTTPException) as exc:
        parse_ai_response(message)
    assert exc.value.status_code == 502
    assert exc.value.detail == "Anthropic returned malformed structured output"


def test_board_update_supports_multiple_operations(tmp_path):
    database_path = tmp_path / "kanban.sqlite3"
    initialize_database(database_path)
    connection = connect_database(database_path)
    try:
        update = BoardUpdate.model_validate({
            "operations": [
                {
                    "action": "create",
                    "column_id": "col-backlog",
                    "title": "Created by AI",
                    "position": 0,
                },
                {
                    "action": "edit",
                    "card_id": "card-1",
                    "title": "Edited by AI",
                },
                {
                    "action": "move",
                    "card_id": "card-1",
                    "column_id": "col-review",
                    "position": 0,
                },
                {
                    "action": "delete",
                    "card_id": "card-2",
                },
            ]
        })
        with transaction(connection):
            apply_board_update(connection, "board-1", update)

        created = connection.execute(
            "SELECT id, title FROM cards WHERE title = 'Created by AI'"
        ).fetchone()
        assert created is not None
        assert connection.execute(
            "SELECT title FROM cards WHERE id = 'card-1'"
        ).fetchone()["title"] == "Edited by AI"
        assert connection.execute(
            "SELECT column_id FROM cards WHERE id = 'card-1'"
        ).fetchone()["column_id"] == "col-review"
        assert connection.execute(
            "SELECT id FROM cards WHERE id = 'card-2'"
        ).fetchone() is None
    finally:
        connection.close()


def test_invalid_references_roll_back_all_board_updates(tmp_path):
    database_path = tmp_path / "kanban.sqlite3"
    initialize_database(database_path)
    connection = connect_database(database_path)
    try:
        update = BoardUpdate.model_validate({
            "operations": [
                {
                    "action": "edit",
                    "card_id": "card-1",
                    "title": "Should not persist",
                },
                {
                    "action": "move",
                    "card_id": "card-1",
                    "column_id": "missing-column",
                },
            ]
        })
        with pytest.raises(HTTPException) as exc:
            with transaction(connection):
                apply_board_update(connection, "board-1", update)

        assert exc.value.status_code == 422
        assert exc.value.detail == "Invalid column reference."
        assert connection.execute(
            "SELECT title FROM cards WHERE id = 'card-1'"
        ).fetchone()["title"] == "Align roadmap themes"
    finally:
        connection.close()


def test_history_is_limited_to_the_latest_20_messages(tmp_path):
    database_path = tmp_path / "kanban.sqlite3"
    initialize_database(database_path)
    connection = connect_database(database_path)
    try:
        conversation_id = get_conversation(connection, "board-1")
        now = "2026-12-01T00:00:00Z"
        connection.executemany(
            """
            INSERT INTO messages (
                id, conversation_id, position, role, content, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    f"message-{index}",
                    conversation_id,
                    index,
                    "user" if index % 2 == 0 else "assistant",
                    f"message {index}",
                    now,
                )
                for index in range(25)
            ],
        )
        history = get_history(connection, conversation_id)
        assert len(history) == 20
        assert history[0]["content"] == "message 5"
        assert history[-1]["content"] == "message 24"
    finally:
        connection.close()


@pytest.mark.asyncio
async def test_connectivity_requires_api_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    with pytest.raises(HTTPException) as exc:
        await check_anthropic_connectivity()

    assert exc.value.status_code == 503
    assert exc.value.detail == "ANTHROPIC_API_KEY is not configured"


@pytest.mark.asyncio
async def test_connectivity_calls_anthropic_and_returns_answer(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr(
        "app.ai.AsyncAnthropic",
        lambda api_key: MockAnthropic(
            api_key,
            SimpleNamespace(
                content=[SimpleNamespace(type="text", text="4")]
            ),
        ),
    )

    answer = await check_anthropic_connectivity()

    assert answer == "4"


@pytest.mark.asyncio
async def test_connectivity_rejects_empty_anthropic_response(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr(
        "app.ai.AsyncAnthropic",
        lambda api_key: MockAnthropic(
            api_key,
            SimpleNamespace(content=[]),
        ),
    )

    with pytest.raises(HTTPException) as exc:
        await check_anthropic_connectivity()

    assert exc.value.status_code == 502
    assert exc.value.detail == "Anthropic returned an empty response"


@pytest.mark.asyncio
async def test_connectivity_reports_provider_errors(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")

    class FailingMessages:
        async def create(self, **kwargs):
            raise AnthropicError("provider unavailable")

    class FailingAnthropic:
        def __init__(self, api_key):
            self.messages = FailingMessages()

    monkeypatch.setattr("app.ai.AsyncAnthropic", FailingAnthropic)

    with pytest.raises(HTTPException) as exc:
        await check_anthropic_connectivity()

    assert exc.value.status_code == 502
    assert exc.value.detail == "Anthropic connectivity check failed"


@pytest.mark.asyncio
@pytest.mark.skipif(
    os.getenv("RUN_LIVE_AI_TEST") != "1",
    reason="Set RUN_LIVE_AI_TEST=1 to enable the live Anthropic check",
)
async def test_live_anthropic_connectivity():
    answer = await check_anthropic_connectivity()
    assert "4" in answer

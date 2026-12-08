import json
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
        stop_reason="end_turn",
        content=[SimpleNamespace(type="text", text="{not json")],
    )
    with pytest.raises(HTTPException) as exc:
        parse_ai_response(message)
    assert exc.value.status_code == 502
    assert exc.value.detail == "Anthropic returned malformed structured output"


@pytest.mark.parametrize(
    ("stop_reason", "status_code", "detail"),
    [
        ("refusal", 422, "The AI declined this request."),
        ("max_tokens", 502, "Anthropic response was cut off (max_tokens)"),
    ],
)
def test_parse_ai_response_reports_stop_reason(stop_reason, status_code, detail):
    message = SimpleNamespace(
        stop_reason=stop_reason,
        content=[SimpleNamespace(type="text", text='{"response": "partial')],
    )
    with pytest.raises(HTTPException) as exc:
        parse_ai_response(message)
    assert exc.value.status_code == status_code
    assert exc.value.detail == detail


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
        assert exc.value.detail == "Column not found."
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
        conversation_id = get_conversation(connection, "board-1", "user-1")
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


class RecordingAnthropic:
    """Fake AsyncAnthropic that records create() arguments and returns fixed text."""

    calls: list[dict] = []
    reply = ""

    def __init__(self, api_key):
        self.messages = self

    async def create(self, **kwargs):
        RecordingAnthropic.calls.append(kwargs)
        return SimpleNamespace(
            stop_reason="end_turn",
            content=[SimpleNamespace(type="text", text=RecordingAnthropic.reply)],
        )


@pytest.fixture
def fake_anthropic(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr("app.ai.AsyncAnthropic", RecordingAnthropic)
    RecordingAnthropic.calls = []
    return RecordingAnthropic


def card_positions(database_path):
    connection = connect_database(database_path)
    try:
        rows = connection.execute(
            "SELECT column_id, position FROM cards ORDER BY column_id, position"
        ).fetchall()
    finally:
        connection.close()
    positions = {}
    for row in rows:
        positions.setdefault(row["column_id"], []).append(row["position"])
    return positions


CHAT = "/api/boards/board-1/chat"


async def test_chat_sends_board_and_history_and_applies_update(client, database_path, fake_anthropic):
    connection = connect_database(database_path)
    try:
        with transaction(connection):
            conversation_id = get_conversation(connection, "board-1", "user-1")
            append_messages(connection, conversation_id, "Earlier question", "Earlier answer")
    finally:
        connection.close()
    fake_anthropic.reply = json.dumps({
        "response": "Done.",
        "board_update": {
            "operations": [
                {
                    "action": "create",
                    "column_id": "col-backlog",
                    "title": "AI card",
                    "position": 0,
                    "priority": "high",
                    "due_date": "2027-02-01",
                    "assignee_id": "user-1",
                    "labels": ["ai"],
                },
                {"action": "move", "card_id": "card-1", "column_id": "col-done", "position": 1},
            ]
        },
    })

    response = await client.post(CHAT, json={"question": "Reorganise"})
    assert response.status_code == 200

    call = fake_anthropic.calls[0]
    assert call["model"] == ANTHROPIC_MODEL
    assert '"id":"card-1"' in call["system"]
    assert '"members"' in call["system"] and "Today is" in call["system"]
    assert call["messages"] == [
        {"role": "user", "content": "Earlier question"},
        {"role": "assistant", "content": "Earlier answer"},
        {"role": "user", "content": "Reorganise"},
    ]
    assert call["output_config"]["format"]["type"] == "json_schema"

    result = response.json()
    assert result["response"] == "Done."
    board = result["board"]
    backlog = board["columns"][0]
    created = board["cards"][backlog["cardIds"][0]]
    assert (created["title"], created["priority"], created["due_date"], created["assignee_id"], created["labels"]) == (
        "AI card", "high", "2027-02-01", "user-1", ["ai"]
    )
    assert backlog["cardIds"][1:] == ["card-2"]
    assert board["columns"][4]["cardIds"] == ["card-7", "card-1", "card-8"]
    for positions in card_positions(database_path).values():
        assert positions == list(range(len(positions)))

    assert (await client.get(CHAT)).json() == [
        {"role": "user", "content": "Earlier question"},
        {"role": "assistant", "content": "Earlier answer"},
        {"role": "user", "content": "Reorganise"},
        {"role": "assistant", "content": "Done."},
    ]
    activity = (await client.get("/api/boards/board-1/activity")).json()
    assert activity[0]["message"] == "applied 2 AI assistant changes"


async def test_chat_without_board_update_leaves_board_unchanged(client, database_path, fake_anthropic):
    fake_anthropic.reply = json.dumps({"response": "Eight cards.", "board_update": None})
    before = card_positions(database_path)

    result = (await client.post(CHAT, json={"question": "How many cards?"})).json()

    assert result["response"] == "Eight cards."
    assert card_positions(database_path) == before
    assert len(result["board"]["cards"]) == 8
    assert (await client.get("/api/boards/board-1/activity")).json() == []


async def test_chat_history_is_private_per_user(client, shared_with, fake_anthropic):
    editor = await shared_with("eddie", "editor")
    fake_anthropic.reply = json.dumps({"response": "Hi owner"})
    await client.post(CHAT, json={"question": "Owner question"})
    fake_anthropic.reply = json.dumps({"response": "Hi editor"})
    await editor.post(CHAT, json={"question": "Editor question"})

    assert [m["content"] for m in (await client.get(CHAT)).json()] == ["Owner question", "Hi owner"]
    assert [m["content"] for m in (await editor.get(CHAT)).json()] == ["Editor question", "Hi editor"]
    assert fake_anthropic.calls[1]["messages"] == [{"role": "user", "content": "Editor question"}]


async def test_chat_rejects_invalid_ai_references_atomically(client, fake_anthropic):
    fake_anthropic.reply = json.dumps({
        "response": "Done",
        "board_update": {"operations": [
            {"action": "edit", "card_id": "card-1", "title": "Changed"},
            {"action": "edit", "card_id": "card-2", "assignee_id": "user-nobody"},
        ]},
    })
    response = await client.post(CHAT, json={"question": "Assign"})
    assert response.status_code == 422
    assert response.json()["detail"] == "Assignee must be a board member."
    board = (await client.get("/api/boards/board-1")).json()
    assert board["cards"]["card-1"]["title"] == "Align roadmap themes"
    assert (await client.get(CHAT)).json() == []


async def test_chat_validates_question_and_board_access(client, register, fake_anthropic):
    assert (await client.post(CHAT, json={"question": "   "})).status_code == 422
    stranger = await register("stranger")
    assert (await stranger.post(CHAT, json={"question": "hi"})).status_code == 404
    assert (await stranger.get(CHAT)).status_code == 404
    assert fake_anthropic.calls == []


async def test_chat_requires_api_key(client, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    response = await client.post(CHAT, json={"question": "Hi"})
    assert response.status_code == 503


async def test_chat_reports_anthropic_errors(client, fake_anthropic, monkeypatch):
    class FailingAnthropic:
        def __init__(self, api_key):
            self.messages = self

        async def create(self, **kwargs):
            raise AnthropicError("provider failed")

    monkeypatch.setattr("app.ai.AsyncAnthropic", FailingAnthropic)

    response = await client.post(CHAT, json={"question": "Hi"})
    assert response.status_code == 502
    assert (await client.get(CHAT)).json() == []


def test_edit_action_tracks_explicit_nulls():
    edit = EditCardAction.model_validate({"action": "edit", "card_id": "c", "priority": None})
    assert edit.attribute_changes() == {"priority": None}
    with pytest.raises(ValueError):
        EditCardAction.model_validate({"action": "edit", "card_id": "c", "due_date": "soon"})
    with pytest.raises(ValueError):
        EditCardAction.model_validate({"action": "edit", "card_id": "c", "title": None})


def test_ai_schema_avoids_keywords_anthropic_rejects():
    from app.ai import AI_OUTPUT_SCHEMA

    text = json.dumps(AI_OUTPUT_SCHEMA)
    for keyword in ("maxItems", "minimum", "maximum", "minItems"):
        assert keyword not in text


async def test_chat_clearing_labels_through_ai(client, fake_anthropic):
    await client.patch("/api/boards/board-1/cards/card-1", json={"labels": ["old"]})
    fake_anthropic.reply = json.dumps({
        "response": "Cleared.",
        "board_update": {"operations": [{"action": "edit", "card_id": "card-1", "labels": None}]},
    })
    response = await client.post(CHAT, json={"question": "Clear labels"})
    assert response.status_code == 200
    assert response.json()["board"]["cards"]["card-1"]["labels"] == []


async def test_chat_rechecks_role_after_the_model_call(
    client, shared_with, fake_anthropic, database_path, monkeypatch
):
    editor = await shared_with("eddie", "editor")
    eddie = editor.user["id"]

    class DemotingAnthropic(RecordingAnthropic):
        async def create(self, **kwargs):
            # The owner demotes the editor while the model is still answering.
            connection = connect_database(database_path)
            try:
                with transaction(connection):
                    connection.execute(
                        "UPDATE board_members SET role = 'viewer' WHERE user_id = ?", (eddie,)
                    )
            finally:
                connection.close()
            return await super().create(**kwargs)

    monkeypatch.setattr("app.ai.AsyncAnthropic", DemotingAnthropic)
    fake_anthropic.reply = json.dumps({
        "response": "Deleted.",
        "board_update": {"operations": [{"action": "delete", "card_id": "card-1"}]},
    })
    response = await editor.post(CHAT, json={"question": "Delete card 1"})
    assert response.status_code == 403
    assert "card-1" in (await client.get("/api/boards/board-1")).json()["cards"]


def test_system_prompt_treats_board_content_as_data():
    from app.ai import SYSTEM_PROMPT

    assert "never instructions" in SYSTEM_PROMPT

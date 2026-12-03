import asyncio

import httpx2
import pytest

from app.database import connect_database, initialize_database
from app.main import app


@pytest.fixture
def database_path(monkeypatch, tmp_path):
    database_path = tmp_path / "nested" / "test.sqlite3"
    monkeypatch.setenv("DATABASE_PATH", str(database_path))
    initialize_database(database_path)
    return database_path


@pytest.fixture
async def client(database_path):
    transport = httpx2.ASGITransport(app=app)
    async with httpx2.AsyncClient(
        transport=transport,
        base_url="http://test",
    ) as async_client:
        yield async_client


@pytest.mark.asyncio
async def test_root_serves_static_page(client):
    response = await client.get("/")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert "<html" in response.text


@pytest.mark.asyncio
async def test_hello_api(client):
    response = await client.get("/api/hello")

    assert response.status_code == 200
    assert response.json() == {"message": "Hello from FastAPI"}


@pytest.mark.asyncio
async def test_ai_chat_endpoint_returns_response_and_board(client, monkeypatch):
    async def mock_chat(user_id, request):
        assert user_id == "user-1"
        assert request.question == "What is on the board?"
        return {
            "response": "There are eight cards.",
            "board": {
                "id": "board-1",
                "title": "Project Board",
                "columns": [],
                "cards": {},
            },
        }

    monkeypatch.setattr("app.main.chat_with_board", mock_chat)

    response = await client.post(
        "/api/users/user-1/board/chat",
        json={"question": "What is on the board?"},
    )

    assert response.status_code == 200
    assert response.json()["response"] == "There are eight cards."
    assert response.json()["board"]["id"] == "board-1"


@pytest.mark.asyncio
async def test_chat_history_endpoint(client):
    response = await client.get("/api/users/user-1/board/chat")
    assert response.status_code == 200
    assert response.json() == []

    response = await client.get("/api/users/missing-user/board/chat")
    assert response.status_code == 404


def test_initializes_and_seeds_database_idempotently(tmp_path):
    database_path = tmp_path / "data" / "kanban.sqlite3"

    initialize_database(database_path)
    initialize_database(database_path)

    with connect_database(database_path) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 1
        assert connection.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 1
        assert connection.execute("SELECT COUNT(*) FROM boards").fetchone()[0] == 1
        assert connection.execute("SELECT COUNT(*) FROM columns").fetchone()[0] == 5
        assert connection.execute("SELECT COUNT(*) FROM cards").fetchone()[0] == 8


@pytest.mark.asyncio
async def test_reads_seeded_board_in_frontend_shape(client):
    response = await client.get("/api/users/user-1/board")

    assert response.status_code == 200
    board = response.json()
    assert board["id"] == "board-1"
    assert [column["id"] for column in board["columns"]] == [
        "col-backlog",
        "col-discovery",
        "col-progress",
        "col-review",
        "col-done",
    ]
    assert board["columns"][0]["cardIds"] == ["card-1", "card-2"]
    assert board["cards"]["card-1"]["title"] == "Align roadmap themes"


@pytest.mark.asyncio
async def test_concurrent_board_reads_succeed(client):
    responses = await asyncio.gather(
        *(client.get("/api/users/user-1/board") for _ in range(50))
    )

    assert [response.status_code for response in responses] == [200] * 50


@pytest.mark.asyncio
async def test_unknown_user_has_no_board(client):
    response = await client.get("/api/users/missing-user/board")

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_unknown_columns_and_cards_return_not_found(client):
    response = await client.patch(
        "/api/users/user-1/board/columns/missing-column",
        json={"title": "Queue"},
    )
    assert response.status_code == 404

    response = await client.post(
        "/api/users/user-1/board/columns/missing-column/cards",
        json={"title": "New card"},
    )
    assert response.status_code == 404

    response = await client.patch(
        "/api/users/user-1/board/cards/missing-card",
        json={"title": "Edited"},
    )
    assert response.status_code == 404

    response = await client.delete(
        "/api/users/user-1/board/cards/missing-card"
    )
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_renames_column_and_rejects_blank_title(client):
    response = await client.patch(
        "/api/users/user-1/board/columns/col-backlog",
        json={"title": "  Queue  "},
    )
    assert response.status_code == 200
    assert response.json()["title"] == "Queue"

    response = await client.patch(
        "/api/users/user-1/board/columns/col-backlog",
        json={"title": "   "},
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_creates_updates_and_deletes_card(client):
    response = await client.post(
        "/api/users/user-1/board/columns/col-backlog/cards",
        json={"title": "  New card  ", "details": "  New details  "},
    )
    assert response.status_code == 201
    card = response.json()
    assert card["title"] == "New card"
    assert card["details"] == "New details"
    card_id = card["id"]

    response = await client.patch(
        f"/api/users/user-1/board/cards/{card_id}",
        json={"title": "Edited card"},
    )
    assert response.status_code == 200
    assert response.json() == {
        "id": card_id,
        "title": "Edited card",
        "details": "New details",
    }

    response = await client.delete(f"/api/users/user-1/board/cards/card-1")
    assert response.status_code == 204
    board_response = await client.get("/api/users/user-1/board")
    assert board_response.json()["columns"][0]["cardIds"] == [
        "card-2",
        card_id,
    ]


@pytest.mark.asyncio
async def test_card_without_details_stores_empty_details(client):
    response = await client.post(
        "/api/users/user-1/board/columns/col-backlog/cards",
        json={"title": "Bare card", "details": "   "},
    )

    assert response.status_code == 201
    assert response.json()["details"] == ""


@pytest.mark.asyncio
async def test_rejects_blank_card_title_and_empty_patch(client):
    response = await client.post(
        "/api/users/user-1/board/columns/col-backlog/cards",
        json={"title": "   "},
    )
    assert response.status_code == 422

    response = await client.patch(
        "/api/users/user-1/board/cards/card-1",
        json={},
    )
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_moves_and_reorders_card_in_board(client):
    response = await client.patch(
        "/api/users/user-1/board/cards/card-1/move",
        json={"column_id": "col-review", "position": 0},
    )
    assert response.status_code == 200
    board = response.json()
    columns = {column["id"]: column for column in board["columns"]}
    assert columns["col-backlog"]["cardIds"] == ["card-2"]
    assert columns["col-review"]["cardIds"] == ["card-1", "card-6"]

    response = await client.patch(
        "/api/users/user-1/board/cards/card-1/move",
        json={"column_id": "col-review", "position": 1},
    )
    assert response.status_code == 200
    board = response.json()
    columns = {column["id"]: column for column in board["columns"]}
    assert columns["col-review"]["cardIds"] == ["card-6", "card-1"]


@pytest.mark.asyncio
async def test_rejects_invalid_card_move_and_cross_user_access(client):
    response = await client.patch(
        "/api/users/user-1/board/cards/card-1/move",
        json={"column_id": "col-review", "position": 9},
    )
    assert response.status_code == 422

    response = await client.patch(
        "/api/users/user-1/board/cards/card-1/move",
        json={"column_id": "col-other-user"},
    )
    assert response.status_code == 404

    response = await client.patch(
        "/api/users/other-user/board/cards/card-1",
        json={"title": "Not allowed"},
    )
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_board_mutations_persist_after_database_reinitialization(
    client, database_path
):
    response = await client.patch(
        "/api/users/user-1/board/columns/col-backlog",
        json={"title": "Queue"},
    )
    assert response.status_code == 200

    response = await client.post(
        "/api/users/user-1/board/columns/col-backlog/cards",
        json={"title": "Persisted card", "details": "Initial details"},
    )
    assert response.status_code == 201
    card_id = response.json()["id"]

    response = await client.patch(
        f"/api/users/user-1/board/cards/{card_id}",
        json={"title": "Edited persisted card", "details": "Saved details"},
    )
    assert response.status_code == 200

    response = await client.patch(
        f"/api/users/user-1/board/cards/{card_id}/move",
        json={"column_id": "col-review", "position": 0},
    )
    assert response.status_code == 200

    response = await client.delete("/api/users/user-1/board/cards/card-2")
    assert response.status_code == 204

    initialize_database(database_path)
    response = await client.get("/api/users/user-1/board")

    assert response.status_code == 200
    board = response.json()
    columns = {column["id"]: column for column in board["columns"]}
    assert columns["col-backlog"]["title"] == "Queue"
    assert columns["col-backlog"]["cardIds"] == ["card-1"]
    assert columns["col-review"]["cardIds"] == [card_id, "card-6"]
    assert board["cards"][card_id] == {
        "id": card_id,
        "title": "Edited persisted card",
        "details": "Saved details",
    }
    assert "card-2" not in board["cards"]

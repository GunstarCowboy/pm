from collections.abc import AsyncIterator, Awaitable, Callable

import httpx2
import pytest

from app.database import initialize_database
from app.main import app

BASE_URL = "http://testserver.local"


@pytest.fixture
def database_path(monkeypatch, tmp_path):
    database_path = tmp_path / "nested" / "test.sqlite3"
    monkeypatch.setenv("DATABASE_PATH", str(database_path))
    initialize_database(database_path)
    return database_path


@pytest.fixture
async def make_client(database_path) -> AsyncIterator[Callable[[], httpx2.AsyncClient]]:
    """Factory for independent clients; each keeps its own session cookie."""
    clients: list[httpx2.AsyncClient] = []

    def factory() -> httpx2.AsyncClient:
        client = httpx2.AsyncClient(transport=httpx2.ASGITransport(app=app), base_url=BASE_URL)
        clients.append(client)
        return client

    yield factory
    for client in clients:
        await client.aclose()


@pytest.fixture
async def anonymous(make_client) -> httpx2.AsyncClient:
    return make_client()


@pytest.fixture
async def client(make_client) -> httpx2.AsyncClient:
    """Signed in as the seeded demo user (user-1, owner of board-1)."""
    client = make_client()
    response = await client.post("/api/auth/login", json={"username": "user", "password": "password"})
    assert response.status_code == 200
    return client


@pytest.fixture
async def register(make_client) -> Callable[..., Awaitable[httpx2.AsyncClient]]:
    async def register_user(username: str, display_name: str | None = None) -> httpx2.AsyncClient:
        client = make_client()
        response = await client.post(
            "/api/auth/register",
            json={"username": username, "password": "secret-pass", "display_name": display_name},
        )
        assert response.status_code == 201, response.text
        client.user = response.json()
        return client

    return register_user


@pytest.fixture
async def shared_with(client, register):
    """Return a factory that registers a user and shares board-1 with them in a role."""

    async def share(username: str, role: str = "editor") -> httpx2.AsyncClient:
        other = await register(username)
        response = await client.post(
            "/api/boards/board-1/members", json={"username": username, "role": role}
        )
        assert response.status_code == 201, response.text
        return other

    return share

import pytest


async def test_health_and_static_root(anonymous):
    assert (await anonymous.get("/api/health")).json() == {"status": "ok"}
    response = await anonymous.get("/")
    assert response.status_code == 200
    assert "<html" in response.text


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/api/auth/me"),
        ("get", "/api/boards"),
        ("get", "/api/boards/board-1"),
        ("get", "/api/boards/board-1/chat"),
        ("get", "/api/users?q=us"),
        ("post", "/api/boards"),
    ],
)
async def test_api_requires_a_session(anonymous, method, path):
    response = await getattr(anonymous, method)(path)
    assert response.status_code == 401
    assert response.json()["detail"] == "Sign in required."


async def test_demo_user_logs_in_and_out(anonymous):
    response = await anonymous.post("/api/auth/login", json={"username": "User", "password": "password"})
    assert response.status_code == 200
    assert response.json() == {"id": "user-1", "username": "user", "display_name": "user"}
    cookie = response.headers["set-cookie"]
    assert "pm_session=" in cookie and "HttpOnly" in cookie and "samesite=lax" in cookie.lower()

    assert (await anonymous.get("/api/auth/me")).json()["id"] == "user-1"

    assert (await anonymous.post("/api/auth/logout")).status_code == 204
    assert (await anonymous.get("/api/auth/me")).status_code == 401


async def test_logout_revokes_the_session_server_side(client, make_client):
    token = client.cookies["pm_session"]
    await client.post("/api/auth/logout")

    replay = make_client()
    replay.cookies.set("pm_session", token)
    assert (await replay.get("/api/auth/me")).status_code == 401


async def test_rejects_bad_credentials(anonymous):
    for payload in (
        {"username": "user", "password": "wrong"},
        {"username": "nobody", "password": "password"},
    ):
        response = await anonymous.post("/api/auth/login", json=payload)
        assert response.status_code == 401
        assert response.json()["detail"] == "Incorrect username or password."


async def test_register_creates_user_session_and_starter_board(anonymous):
    response = await anonymous.post(
        "/api/auth/register",
        json={"username": "  Alice ", "password": "secret-pass", "display_name": " Alice A. "},
    )
    assert response.status_code == 201
    user = response.json()
    assert user["username"] == "alice"
    assert user["display_name"] == "Alice A."
    assert user["id"].startswith("user-")

    boards = (await anonymous.get("/api/boards")).json()
    assert len(boards) == 1
    assert boards[0]["role"] == "owner"
    assert boards[0]["title"] == "My first board"
    board = (await anonymous.get(f"/api/boards/{boards[0]['id']}")).json()
    assert [column["title"] for column in board["columns"]] == [
        "Backlog", "Discovery", "In Progress", "Review", "Done"
    ]


async def test_register_defaults_display_name_and_rejects_duplicates(anonymous, make_client):
    response = await anonymous.post("/api/auth/register", json={"username": "bob", "password": "secret-pass"})
    assert response.json()["display_name"] == "bob"

    duplicate = await make_client().post("/api/auth/register", json={"username": "BOB", "password": "secret-pass"})
    assert duplicate.status_code == 409


@pytest.mark.parametrize(
    "payload",
    [
        {"username": "ab", "password": "secret-pass"},
        {"username": "has space", "password": "secret-pass"},
        {"username": "valid", "password": "short"},
        {"username": "valid", "password": "secret-pass", "display_name": "x" * 61},
        {"username": "valid", "password": "secret-pass", "extra": True},
    ],
)
async def test_register_validates_input(anonymous, payload):
    assert (await anonymous.post("/api/auth/register", json=payload)).status_code == 422


async def test_update_display_name_and_password(client, make_client):
    response = await client.patch("/api/auth/me", json={"display_name": "Demo Person"})
    assert response.status_code == 200
    assert response.json()["display_name"] == "Demo Person"
    assert (await client.get("/api/auth/me")).json()["display_name"] == "Demo Person"

    wrong = await client.patch(
        "/api/auth/me", json={"current_password": "nope", "new_password": "new-password"}
    )
    assert wrong.status_code == 403

    changed = await client.patch(
        "/api/auth/me", json={"current_password": "password", "new_password": "new-password"}
    )
    assert changed.status_code == 200

    fresh = make_client()
    assert (await fresh.post("/api/auth/login", json={"username": "user", "password": "password"})).status_code == 401
    assert (await fresh.post("/api/auth/login", json={"username": "user", "password": "new-password"})).status_code == 200


async def test_profile_update_validates(client):
    assert (await client.patch("/api/auth/me", json={"display_name": "   "})).status_code == 422
    assert (
        await client.patch("/api/auth/me", json={"current_password": "password", "new_password": "short"})
    ).status_code == 422


async def test_user_search_excludes_self_and_escapes_wildcards(client, register):
    await register("alice", "Alice Anders")
    await register("alfred")
    await register("bob_smith")

    names = lambda response: [user["username"] for user in response.json()]  # noqa: E731
    assert names(await client.get("/api/users", params={"q": "al"})) == ["alfred", "alice"]
    assert names(await client.get("/api/users", params={"q": "alice a"})) == ["alice"]
    assert names(await client.get("/api/users", params={"q": "us"})) == []
    assert names(await client.get("/api/users", params={"q": "%"})) == []
    assert names(await client.get("/api/users", params={"q": "bob_"})) == ["bob_smith"]
    assert names(await client.get("/api/users", params={"q": "  "})) == []


async def test_password_change_signs_out_other_sessions(client, make_client):
    other = make_client()
    await other.post("/api/auth/login", json={"username": "user", "password": "password"})
    assert (await other.get("/api/auth/me")).status_code == 200

    response = await client.patch(
        "/api/auth/me", json={"current_password": "password", "new_password": "new-password"}
    )
    assert response.status_code == 200
    assert (await client.get("/api/auth/me")).status_code == 200, "current session stays"
    assert (await other.get("/api/auth/me")).status_code == 401

    # Changing only the display name keeps other sessions.
    again = make_client()
    await again.post("/api/auth/login", json={"username": "user", "password": "new-password"})
    await client.patch("/api/auth/me", json={"display_name": "Still here"})
    assert (await again.get("/api/auth/me")).status_code == 200

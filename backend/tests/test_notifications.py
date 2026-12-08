import json

from app.database import connect_database

BOARD = "/api/boards/board-1"


async def notifications(client):
    response = await client.get("/api/me/notifications")
    assert response.status_code == 200
    return response.json()


async def test_sharing_and_role_changes_notify_the_member(client, shared_with):
    editor = await shared_with("eddie", "editor")
    await client.patch(f"{BOARD}/members/{editor.user['id']}", json={"role": "viewer"})

    data = await notifications(editor)
    assert data["unread"] == 2
    assert [(n["message"], n["actor"]["username"], n["read"]) for n in data["items"]] == [
        ("made you viewer on “Project Board”", "user", False),
        ("shared “Project Board” with you as editor", "user", False),
    ]
    assert data["items"][0]["board_id"] == "board-1" and data["items"][0]["card_id"] is None
    # The actor is not notified of their own actions.
    assert (await notifications(client))["items"] == []


async def test_assignments_notify_the_assignee_once(client, shared_with):
    editor = await shared_with("eddie", "editor")
    eddie = editor.user["id"]
    created = (
        await client.post(f"{BOARD}/columns/col-backlog/cards", json={"title": "New", "assignee_id": eddie})
    ).json()
    await client.patch(f"{BOARD}/cards/card-1", json={"assignee_id": eddie})
    await client.patch(f"{BOARD}/cards/card-1", json={"title": "Renamed"})  # same assignee: no new note
    await editor.patch(f"{BOARD}/cards/card-2", json={"assignee_id": eddie})  # self-assign: silent

    items = (await notifications(editor))["items"]
    assert [(n["message"], n["card_id"]) for n in items[:2]] == [
        ("assigned you “Align roadmap themes” on Project Board", "card-1"),
        ("assigned you “New” on Project Board", created["id"]),
    ]
    assert len(items) == 3  # plus the share notification


async def test_comments_notify_the_card_assignee(client, shared_with):
    viewer = await shared_with("vera", "viewer")
    await client.patch(f"{BOARD}/cards/card-1", json={"assignee_id": "user-1"})
    await viewer.post(f"{BOARD}/cards/card-1/comments", json={"body": "Question"})
    await client.post(f"{BOARD}/cards/card-1/comments", json={"body": "My own comment"})

    items = (await notifications(client))["items"]
    assert [(n["message"], n["actor"]["username"]) for n in items] == [
        ("commented on “Align roadmap themes”", "vera")
    ]


async def test_mark_read_selected_or_all(client, shared_with):
    editor = await shared_with("eddie", "editor")
    eddie = editor.user["id"]
    await client.patch(f"{BOARD}/cards/card-1", json={"assignee_id": eddie})
    await client.patch(f"{BOARD}/cards/card-2", json={"assignee_id": eddie})
    first = (await notifications(editor))["items"][0]["id"]

    assert (await editor.post("/api/me/notifications/read", json={"ids": [first]})).status_code == 204
    data = await notifications(editor)
    assert data["unread"] == 2
    assert [n["read"] for n in data["items"]] == [True, False, False]

    # Other users' notification ids are ignored.
    await client.post("/api/me/notifications/read", json={"ids": [n["id"] for n in data["items"]]})
    assert (await notifications(editor))["unread"] == 2

    await editor.post("/api/me/notifications/read", json={})
    assert (await notifications(editor))["unread"] == 0


async def test_notifications_hide_boards_the_user_left_and_follow_deletes(client, shared_with, database_path):
    editor = await shared_with("eddie", "editor")
    await client.patch(f"{BOARD}/cards/card-1", json={"assignee_id": editor.user["id"]})
    await client.delete(f"{BOARD}/cards/card-1")
    item = (await notifications(editor))["items"][0]
    assert item["card_id"] is None, "deleted card is unlinked, notification kept"

    await client.delete(f"{BOARD}/members/{editor.user['id']}")
    assert await notifications(editor) == {"unread": 0, "items": []}

    await client.delete(BOARD)
    connection = connect_database(database_path)
    try:
        assert connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0] == 0
    finally:
        connection.close()


async def test_ai_assignments_notify(client, shared_with, monkeypatch):
    from types import SimpleNamespace

    editor = await shared_with("eddie", "editor")
    reply = json.dumps({
        "response": "Assigned.",
        "board_update": {"operations": [{"action": "edit", "card_id": "card-3", "assignee_id": editor.user["id"]}]},
    })

    class FakeAnthropic:
        def __init__(self, api_key):
            self.messages = self

        async def create(self, **kwargs):
            return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=reply)])

    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr("app.ai.AsyncAnthropic", FakeAnthropic)
    assert (await client.post(f"{BOARD}/chat", json={"question": "Give card 3 to Eddie"})).status_code == 200
    item = (await notifications(editor))["items"][0]
    assert (item["message"], item["actor"]["username"], item["card_id"]) == (
        "assigned you “Prototype analytics view” on Project Board", "user", "card-3"
    )


async def test_notification_endpoints_validate(client, anonymous):
    assert (await anonymous.get("/api/me/notifications")).status_code == 401
    assert (await client.get("/api/me/notifications", params={"limit": 0})).status_code == 422
    assert (await client.post("/api/me/notifications/read", json={"ids": ["x"]})).status_code == 422

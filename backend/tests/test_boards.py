import asyncio

import pytest


async def test_reads_seeded_board_in_frontend_shape(client):
    response = await client.get("/api/boards/board-1")
    assert response.status_code == 200
    board = response.json()
    assert board["id"] == "board-1"
    assert board["title"] == "Project Board"
    assert board["role"] == "owner"
    assert [column["id"] for column in board["columns"]] == [
        "col-backlog", "col-discovery", "col-progress", "col-review", "col-done"
    ]
    assert board["columns"][0]["cardIds"] == ["card-1", "card-2"]
    card = board["cards"]["card-1"]
    assert card["title"] == "Align roadmap themes"
    assert card["labels"] == [] and card["priority"] is None and card["comment_count"] == 0
    assert board["members"] == [
        {"id": "user-1", "username": "user", "display_name": "user", "role": "owner"}
    ]


async def test_concurrent_board_reads_succeed(client):
    responses = await asyncio.gather(*(client.get("/api/boards/board-1") for _ in range(50)))
    assert {response.status_code for response in responses} == {200}


async def test_lists_creates_updates_and_deletes_boards(client):
    boards = (await client.get("/api/boards")).json()
    assert [(b["id"], b["role"], b["card_count"], b["done_count"], b["member_count"]) for b in boards] == [
        ("board-1", "owner", 8, 2, 1)
    ]
    assert boards[0]["owner"]["username"] == "user"

    created = await client.post("/api/boards", json={"title": "  Launch  ", "description": " Q1 launch "})
    assert created.status_code == 201
    board = created.json()
    assert (board["title"], board["description"], board["role"]) == ("Launch", "Q1 launch", "owner")
    assert len(board["columns"]) == 5 and board["cards"] == {}

    listed = (await client.get("/api/boards")).json()
    assert listed[0]["id"] == board["id"], "most recently updated board is listed first"

    updated = await client.patch(f"/api/boards/{board['id']}", json={"title": "Launch v2", "description": ""})
    assert updated.status_code == 200
    assert (updated.json()["title"], updated.json()["description"]) == ("Launch v2", "")

    assert (await client.delete(f"/api/boards/{board['id']}")).status_code == 204
    assert (await client.get(f"/api/boards/{board['id']}")).status_code == 404
    assert [b["id"] for b in (await client.get("/api/boards")).json()] == ["board-1"]


@pytest.mark.parametrize("payload", [{"title": "   "}, {"title": "x" * 201}, {"title": "ok", "owner": "x"}])
async def test_board_create_validates(client, payload):
    assert (await client.post("/api/boards", json=payload)).status_code == 422


async def test_other_users_cannot_see_private_boards(client, register):
    stranger = await register("stranger")
    assert (await stranger.get("/api/boards/board-1")).status_code == 404
    assert (await stranger.patch("/api/boards/board-1", json={"title": "Mine"})).status_code == 404
    assert (await stranger.delete("/api/boards/board-1")).status_code == 404
    assert (await stranger.get("/api/boards/board-1/members")).status_code == 404
    assert (await stranger.get("/api/boards/board-1/activity")).status_code == 404
    assert [b["title"] for b in (await stranger.get("/api/boards")).json()] == ["My first board"]


async def test_sharing_grants_access_with_roles(client, shared_with):
    editor = await shared_with("eddie", "editor")
    viewer = await shared_with("vera", "viewer")

    members = (await client.get("/api/boards/board-1/members")).json()
    assert [(m["username"], m["role"]) for m in members] == [
        ("user", "owner"), ("eddie", "editor"), ("vera", "viewer")
    ]

    editor_boards = (await editor.get("/api/boards")).json()
    shared = next(b for b in editor_boards if b["id"] == "board-1")
    assert (shared["role"], shared["owner"]["username"], shared["member_count"]) == ("editor", "user", 3)

    # Editors can change content but not manage sharing or delete the board.
    assert (await editor.patch("/api/boards/board-1/cards/card-1", json={"title": "By editor"})).status_code == 200
    assert (await editor.patch("/api/boards/board-1", json={"title": "Edited"})).status_code == 200
    assert (await editor.post("/api/boards/board-1/members", json={"username": "vera"})).status_code == 403
    assert (await editor.delete("/api/boards/board-1")).status_code == 403

    # Viewers can read and comment but not change content.
    board = (await viewer.get("/api/boards/board-1")).json()
    assert board["role"] == "viewer"
    assert board["cards"]["card-1"]["title"] == "By editor"
    for method, path, body in [
        ("patch", "/api/boards/board-1", {"title": "x"}),
        ("patch", "/api/boards/board-1/cards/card-1", {"title": "x"}),
        ("delete", "/api/boards/board-1/cards/card-1", None),
        ("patch", "/api/boards/board-1/cards/card-1/move", {"column_id": "col-done"}),
        ("post", "/api/boards/board-1/columns/col-backlog/cards", {"title": "x"}),
        ("post", "/api/boards/board-1/columns", {"title": "x"}),
        ("patch", "/api/boards/board-1/columns/col-backlog", {"title": "x"}),
        ("delete", "/api/boards/board-1/columns/col-backlog", None),
        ("post", "/api/boards/board-1/chat", {"question": "hi"}),
    ]:
        kwargs = {"json": body} if body is not None else {}
        response = await viewer.request(method.upper(), path, **kwargs)
        assert response.status_code == 403, (method, path)
        assert response.json()["detail"] == "You do not have permission to change this board."
    comment = await viewer.post("/api/boards/board-1/cards/card-1/comments", json={"body": "Looks good"})
    assert comment.status_code == 201


async def test_member_management(client, shared_with, register):
    editor = await shared_with("eddie", "editor")
    await register("unshared")

    assert (await client.post("/api/boards/board-1/members", json={"username": "ghost"})).status_code == 404
    assert (await client.post("/api/boards/board-1/members", json={"username": "eddie"})).status_code == 409
    assert (
        await client.post("/api/boards/board-1/members", json={"username": "unshared", "role": "owner"})
    ).status_code == 422

    eddie_id = editor.user["id"]
    demoted = await client.patch(f"/api/boards/board-1/members/{eddie_id}", json={"role": "viewer"})
    assert demoted.status_code == 200
    assert {m["username"]: m["role"] for m in demoted.json()}["eddie"] == "viewer"
    assert (await editor.patch("/api/boards/board-1/cards/card-1", json={"title": "x"})).status_code == 403

    # The owner's own membership cannot be changed or removed.
    assert (await client.patch("/api/boards/board-1/members/user-1", json={"role": "viewer"})).status_code == 422
    assert (await client.delete("/api/boards/board-1/members/user-1")).status_code == 422
    assert (await client.delete("/api/boards/board-1/members/missing")).status_code == 404

    assert (await client.delete(f"/api/boards/board-1/members/{eddie_id}")).status_code == 204
    assert (await editor.get("/api/boards/board-1")).status_code == 404


async def test_members_can_leave_and_assignments_are_cleared(client, shared_with):
    editor = await shared_with("eddie", "editor")
    viewer = await shared_with("vera", "viewer")
    eddie_id = editor.user["id"]
    response = await client.patch("/api/boards/board-1/cards/card-1", json={"assignee_id": eddie_id})
    assert response.json()["assignee_id"] == eddie_id

    # A viewer cannot remove someone else, but anyone can leave.
    assert (await viewer.delete(f"/api/boards/board-1/members/{eddie_id}")).status_code == 403
    assert (await editor.delete(f"/api/boards/board-1/members/{eddie_id}")).status_code == 204

    board = (await client.get("/api/boards/board-1")).json()
    assert board["cards"]["card-1"]["assignee_id"] is None
    assert [m["username"] for m in board["members"]] == ["user", "vera"]


async def test_deleting_a_shared_board_removes_access_for_everyone(client, shared_with):
    editor = await shared_with("eddie")
    assert (await client.delete("/api/boards/board-1")).status_code == 204
    assert (await editor.get("/api/boards/board-1")).status_code == 404
    assert [b["id"] for b in (await editor.get("/api/boards")).json()] != ["board-1"]


async def test_activity_feed_records_changes_newest_first(client, shared_with):
    editor = await shared_with("eddie")
    await editor.patch("/api/boards/board-1/cards/card-1/move", json={"column_id": "col-done"})
    await client.patch("/api/boards/board-1/columns/col-review", json={"title": "QA"})

    activity = (await client.get("/api/boards/board-1/activity")).json()
    assert [(a["user"]["username"], a["message"]) for a in activity] == [
        ("user", "renamed column “Review” to “QA”"),
        ("eddie", "moved “Align roadmap themes” to Done"),
        ("user", "shared the board with eddie as editor"),
    ]
    assert len((await client.get("/api/boards/board-1/activity", params={"limit": 1})).json()) == 1
    assert (await client.get("/api/boards/board-1/activity", params={"limit": 0})).status_code == 422

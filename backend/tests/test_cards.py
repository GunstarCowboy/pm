import pytest

from app.database import connect_database, initialize_database

BOARD = "/api/boards/board-1"


async def board(client):
    return (await client.get(BOARD)).json()


def column_cards(board_json, column_id):
    return next(c for c in board_json["columns"] if c["id"] == column_id)["cardIds"]


async def test_unknown_columns_and_cards_return_not_found(client):
    assert (await client.patch(f"{BOARD}/columns/missing", json={"title": "x"})).status_code == 404
    assert (await client.post(f"{BOARD}/columns/missing/cards", json={"title": "x"})).status_code == 404
    assert (await client.patch(f"{BOARD}/cards/missing", json={"title": "x"})).status_code == 404
    assert (await client.delete(f"{BOARD}/cards/missing")).status_code == 404
    assert (await client.get(f"{BOARD}/cards/missing/comments")).status_code == 404
    assert (
        await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": "missing"})
    ).status_code == 404


async def test_column_lifecycle(client):
    renamed = await client.patch(f"{BOARD}/columns/col-backlog", json={"title": "  Queue  "})
    assert renamed.json() == {"id": "col-backlog", "title": "Queue", "cardIds": ["card-1", "card-2"]}
    assert (await client.patch(f"{BOARD}/columns/col-backlog", json={"title": " "})).status_code == 422

    created = await client.post(f"{BOARD}/columns", json={"title": "Blocked"})
    assert created.status_code == 201
    new_id = created.json()["id"]
    assert [c["title"] for c in (await board(client))["columns"]][-1] == "Blocked"

    # Deleting a column removes its cards; positions of remaining columns stay ordered.
    assert (await client.delete(f"{BOARD}/columns/col-backlog")).status_code == 204
    state = await board(client)
    assert [c["id"] for c in state["columns"]] == [
        "col-discovery", "col-progress", "col-review", "col-done", new_id
    ]
    assert "card-1" not in state["cards"]

    # A board keeps at least one column.
    for column in state["columns"][:-1]:
        assert (await client.delete(f"{BOARD}/columns/{column['id']}")).status_code == 204
    last = await client.delete(f"{BOARD}/columns/{new_id}")
    assert last.status_code == 422


async def test_columns_of_another_board_are_not_reachable(client):
    other = (await client.post("/api/boards", json={"title": "Other"})).json()
    other_column = other["columns"][0]["id"]
    assert (await client.patch(f"{BOARD}/columns/{other_column}", json={"title": "x"})).status_code == 404
    assert (
        await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": other_column})
    ).status_code == 404


async def test_creates_card_with_full_attributes(client):
    response = await client.post(
        f"{BOARD}/columns/col-backlog/cards",
        json={
            "title": " Launch plan ",
            "details": "  Draft it  ",
            "priority": "high",
            "due_date": "2027-01-15",
            "assignee_id": "user-1",
            "labels": [" design ", "Design", "infra"],
        },
    )
    assert response.status_code == 201
    card = response.json()
    assert card["title"] == "Launch plan"
    assert card["details"] == "Draft it"
    assert card["priority"] == "high"
    assert card["due_date"] == "2027-01-15"
    assert card["assignee_id"] == "user-1"
    assert card["labels"] == ["design", "infra"]
    assert column_cards(await board(client), "col-backlog")[-1] == card["id"]


async def test_card_without_optional_fields_uses_defaults(client):
    card = (await client.post(f"{BOARD}/columns/col-backlog/cards", json={"title": "Bare"})).json()
    assert (card["details"], card["priority"], card["due_date"], card["assignee_id"], card["labels"]) == (
        "", None, None, None, []
    )


@pytest.mark.parametrize(
    "payload",
    [
        {"title": " "},
        {"title": "ok", "priority": "critical"},
        {"title": "ok", "due_date": "next week"},
        {"title": "ok", "labels": ["x" * 25]},
        {"title": "ok", "labels": [str(i) for i in range(11)]},
        {"title": "ok", "column_id": "col-done"},
    ],
)
async def test_card_create_validates(client, payload):
    assert (await client.post(f"{BOARD}/columns/col-backlog/cards", json=payload)).status_code == 422


async def test_assignee_must_be_a_board_member(client, register):
    outsider = await register("outsider")
    response = await client.post(
        f"{BOARD}/columns/col-backlog/cards", json={"title": "x", "assignee_id": outsider.user["id"]}
    )
    assert response.status_code == 422
    assert response.json()["detail"] == "Assignee must be a board member."
    patch = await client.patch(f"{BOARD}/cards/card-1", json={"assignee_id": outsider.user["id"]})
    assert patch.status_code == 422


async def test_partial_updates_only_touch_given_fields(client):
    await client.patch(f"{BOARD}/cards/card-1", json={"priority": "urgent", "labels": ["a"]})
    response = await client.patch(f"{BOARD}/cards/card-1", json={"details": "New details"})
    card = response.json()
    assert (card["title"], card["details"], card["priority"], card["labels"]) == (
        "Align roadmap themes", "New details", "urgent", ["a"]
    )

    cleared = (await client.patch(f"{BOARD}/cards/card-1", json={"priority": None, "due_date": None})).json()
    assert cleared["priority"] is None and cleared["labels"] == ["a"]

    assert (await client.patch(f"{BOARD}/cards/card-1", json={})).status_code == 422
    assert (await client.patch(f"{BOARD}/cards/card-1", json={"title": None})).status_code == 422
    assert (await client.patch(f"{BOARD}/cards/card-1", json={"title": "  "})).status_code == 422


async def test_deletes_card_and_compacts_positions(client, database_path):
    assert (await client.delete(f"{BOARD}/cards/card-1")).status_code == 204
    assert column_cards(await board(client), "col-backlog") == ["card-2"]
    connection = connect_database(database_path)
    try:
        assert connection.execute(
            "SELECT position FROM cards WHERE id = 'card-2'"
        ).fetchone()[0] == 0
    finally:
        connection.close()


async def test_moves_and_reorders_cards(client):
    response = await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": "col-done", "position": 1})
    assert response.status_code == 200
    state = response.json()
    assert column_cards(state, "col-backlog") == ["card-2"]
    assert column_cards(state, "col-done") == ["card-7", "card-1", "card-8"]

    state = (await client.patch(f"{BOARD}/cards/card-8/move", json={"column_id": "col-done", "position": 0})).json()
    assert column_cards(state, "col-done") == ["card-8", "card-7", "card-1"]

    state = (await client.patch(f"{BOARD}/cards/card-2/move", json={"column_id": "col-done"})).json()
    assert column_cards(state, "col-done")[-1] == "card-2"

    assert (
        await client.patch(f"{BOARD}/cards/card-7/move", json={"column_id": "col-review", "position": 5})
    ).status_code == 422
    assert (
        await client.patch(f"{BOARD}/cards/card-7/move", json={"column_id": "col-review", "position": -1})
    ).status_code == 422


async def test_stamps_review_and_done_times(client):
    def stages(state, card_id):
        card = state["cards"][card_id]
        return card["review_at"], card["done_at"]

    state = await board(client)
    assert stages(state, "card-1") == (None, None)

    state = (await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": "col-review"})).json()
    review_at, done_at = stages(state, "card-1")
    assert review_at and done_at is None

    # Reordering within a column keeps the stamp.
    state = (await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": "col-review", "position": 0})).json()
    assert stages(state, "card-1") == (review_at, None)

    state = (await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": "col-done"})).json()
    assert stages(state, "card-1")[0] == review_at and stages(state, "card-1")[1]

    state = (await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": "col-review"})).json()
    assert stages(state, "card-1")[1] is None

    state = (await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": "col-progress"})).json()
    assert stages(state, "card-1") == (None, None)

    # Cards created in the last column are done immediately; stages follow column order, not titles.
    created = (await client.post(f"{BOARD}/columns/col-done/cards", json={"title": "Shipped"})).json()
    assert created["review_at"] is None and created["done_at"]
    await client.patch(f"{BOARD}/columns/col-done/move", json={"position": 0})
    state = (await client.patch(f"{BOARD}/cards/card-1/move", json={"column_id": "col-review"})).json()
    assert stages(state, "card-1")[1]


async def test_board_mutations_persist_after_database_reinitialization(client, database_path):
    await client.patch(f"{BOARD}/columns/col-backlog", json={"title": "Queue"})
    created = (await client.post(f"{BOARD}/columns/col-backlog/cards", json={"title": "Persisted"})).json()
    initialize_database(database_path)
    state = await board(client)
    assert state["columns"][0]["title"] == "Queue"
    assert state["cards"][created["id"]]["title"] == "Persisted"


async def test_comments_lifecycle(client, shared_with):
    viewer = await shared_with("vera", "viewer")
    editor = await shared_with("eddie", "editor")

    mine = (await client.post(f"{BOARD}/cards/card-1/comments", json={"body": " First! "})).json()
    assert mine["body"] == "First!"
    assert mine["author"]["username"] == "user"
    theirs = (await viewer.post(f"{BOARD}/cards/card-1/comments", json={"body": "Second"})).json()

    comments = (await editor.get(f"{BOARD}/cards/card-1/comments")).json()
    assert [(c["author"]["username"], c["body"]) for c in comments] == [("user", "First!"), ("vera", "Second")]
    assert (await board(client))["cards"]["card-1"]["comment_count"] == 2

    assert (await client.post(f"{BOARD}/cards/card-1/comments", json={"body": "  "})).status_code == 422

    # Only the author or the board owner can delete a comment.
    assert (await editor.delete(f"{BOARD}/cards/card-1/comments/{theirs['id']}")).status_code == 403
    assert (await viewer.delete(f"{BOARD}/cards/card-1/comments/{theirs['id']}")).status_code == 204
    assert (await client.delete(f"{BOARD}/cards/card-1/comments/{theirs['id']}")).status_code == 404
    assert (await client.delete(f"{BOARD}/cards/card-2/comments/{mine['id']}")).status_code == 404
    assert (await client.delete(f"{BOARD}/cards/card-1/comments/{mine['id']}")).status_code == 204

    # Deleting a card removes its comments.
    await client.post(f"{BOARD}/cards/card-2/comments", json={"body": "bye"})
    await client.delete(f"{BOARD}/cards/card-2")
    assert (await client.get(f"{BOARD}/cards/card-2/comments")).status_code == 404


async def test_my_cards_lists_open_assigned_cards_across_boards(client, shared_with):
    editor = await shared_with("eddie")
    eddie = editor.user["id"]
    other_board = (await editor.get("/api/boards")).json()
    own_board_id = next(b["id"] for b in other_board if b["role"] == "owner")
    own_board = (await editor.get(f"/api/boards/{own_board_id}")).json()

    await client.patch(f"{BOARD}/cards/card-1", json={"assignee_id": eddie, "due_date": "2030-01-02"})
    await client.patch(f"{BOARD}/cards/card-2", json={"assignee_id": eddie, "priority": "urgent"})
    await client.patch(f"{BOARD}/cards/card-3", json={"assignee_id": eddie, "due_date": "2029-06-01"})
    await client.patch(f"{BOARD}/cards/card-7", json={"assignee_id": eddie})  # in Done: excluded
    await client.patch(f"{BOARD}/cards/card-4", json={"assignee_id": "user-1"})  # someone else
    mine = await editor.post(
        f"/api/boards/{own_board_id}/columns/{own_board['columns'][0]['id']}/cards",
        json={"title": "Personal task", "assignee_id": eddie, "priority": "low"},
    )
    assert mine.status_code == 201

    items = (await editor.get("/api/me/cards")).json()
    assert [(i["card"]["title"], i["board_title"], i["column_title"]) for i in items] == [
        ("Prototype analytics view", "Project Board", "Discovery"),
        ("Align roadmap themes", "Project Board", "Backlog"),
        ("Gather customer signals", "Project Board", "Backlog"),
        ("Personal task", "My first board", "Backlog"),
    ]
    assert items[0]["board_id"] == "board-1" and items[0]["column_id"] == "col-discovery"

    # Losing access to a board removes its cards (and the assignment) from the list.
    await client.delete(f"{BOARD}/members/{eddie}")
    assert [i["card"]["title"] for i in (await editor.get("/api/me/cards")).json()] == ["Personal task"]


async def test_reorders_columns(client, shared_with, database_path):
    response = await client.patch(f"{BOARD}/columns/col-done/move", json={"position": 0})
    assert response.status_code == 200
    assert [c["id"] for c in response.json()["columns"]] == [
        "col-done", "col-backlog", "col-discovery", "col-progress", "col-review"
    ]
    state = (await client.patch(f"{BOARD}/columns/col-done/move", json={"position": 4})).json()
    assert [c["id"] for c in state["columns"]][-1] == "col-done"
    assert column_cards(state, "col-done") == ["card-7", "card-8"], "cards travel with their column"

    connection = connect_database(database_path)
    try:
        positions = [row[0] for row in connection.execute(
            "SELECT position FROM columns WHERE board_id = 'board-1' ORDER BY position"
        )]
    finally:
        connection.close()
    assert positions == [0, 1, 2, 3, 4]

    assert (await client.patch(f"{BOARD}/columns/col-done/move", json={"position": 5})).status_code == 422
    assert (await client.patch(f"{BOARD}/columns/col-done/move", json={"position": -1})).status_code == 422
    assert (await client.patch(f"{BOARD}/columns/missing/move", json={"position": 0})).status_code == 404
    viewer = await shared_with("vera", "viewer")
    assert (await viewer.patch(f"{BOARD}/columns/col-done/move", json={"position": 0})).status_code == 403


async def test_null_clears_labels_and_details(client):
    await client.patch(f"{BOARD}/cards/card-1", json={"labels": ["a", "b"]})
    response = await client.patch(f"{BOARD}/cards/card-1", json={"labels": None, "details": None})
    assert response.status_code == 200
    assert (response.json()["labels"], response.json()["details"]) == ([], "")
    created = await client.post(
        f"{BOARD}/columns/col-backlog/cards", json={"title": "x", "labels": None, "details": None}
    )
    assert (created.json()["labels"], created.json()["details"]) == ([], "")

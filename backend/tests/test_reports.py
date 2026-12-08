from datetime import datetime, timedelta, timezone

from app.database import connect_database

BOARD = "/api/boards/board-1"


def ago(days: int) -> str:
    moment = datetime.now(timezone.utc) - timedelta(days=days)
    return moment.isoformat(timespec="seconds").replace("+00:00", "Z")


async def reports(client, days: int = 90):
    response = await client.get(f"{BOARD}/reports", params={"days": days})
    assert response.status_code == 200, response.text
    return response.json()


async def test_reports_summarize_the_board(client):
    await client.patch(
        f"{BOARD}/cards/card-1",
        json={"assignee_id": "user-1", "priority": "high", "due_date": "2020-01-01", "labels": ["api"]},
    )
    await client.patch(f"{BOARD}/cards/card-2/move", json={"column_id": "col-review"})
    await client.patch(f"{BOARD}/cards/card-2/move", json={"column_id": "col-done"})
    await client.post(f"{BOARD}/cards/card-1/comments", json={"body": "On it"})

    data = await reports(client)

    assert data["done_column_id"] == "col-done" and data["review_column_id"] == "col-review"
    snapshot = data["snapshot"]
    assert (snapshot["total"], snapshot["open"], snapshot["done"]) == (8, 5, 3)
    assert [column["count"] for column in snapshot["columns"]] == [1, 1, 2, 1, 3]
    assert snapshot["open_by_priority"] == {"urgent": 0, "high": 1, "medium": 0, "low": 0, "none": 4}

    mine, unassigned = data["workload"][0], data["workload"][-1]
    assert mine["user"]["id"] == "user-1"
    assert (mine["open"], mine["high_priority"], mine["overdue"]) == (1, 1, 1)
    assert unassigned["user"] is None and unassigned["open"] == 4

    assert data["due"]["overdue"] == 1 and data["due"]["no_date"] == 4
    assert data["due"]["overdue_cards"][0]["id"] == "card-1"

    assert len(data["throughput"]) == 13
    assert data["throughput"][-1]["count"] == 1

    cycle = data["cycle_time"]
    # Seeded done cards predate the done_at timestamp.
    assert (cycle["completed"], cycle["missing_done_time"]) == (1, 2)
    assert cycle["lead"]["count"] == 1 and cycle["review"]["count"] == 1
    assert cycle["by_priority"] == [{"key": "none", "user": None, "count": 1, "median_days": 0.0}]

    # card-6 was seeded into review, so it has no review time.
    assert [(card["id"], card["days"]) for card in data["review_queue"]] == [("card-6", None)]

    assert data["aging"]["buckets"][0] == {"label": "Under 1 week", "count": 5}
    assert data["aging"]["stale"] == []
    assert data["labels"] == [{"label": "api", "open": 1, "done": 0, "median_cycle_days": None}]

    assert data["collaboration"]["activity"][0]["user"]["id"] == "user-1"
    assert data["collaboration"]["most_discussed"] == [
        {"id": "card-1", "title": "Align roadmap themes", "comments": 1}
    ]

    flow = data["flow"]
    # card-2's Backlog stay began before move history, so only its Review stay counts.
    assert [column["stays"] for column in flow["time_in_column"]] == [0, 0, 0, 1]
    assert flow["reopened"] == 0
    assert [(row["user"]["id"], row["count"]) for row in flow["completed_by"]] == [("user-1", 1)]
    assert flow["cumulative"][-1]["counts"] == [1, 1, 2, 1, 3]


async def test_reports_use_card_history(client, database_path):
    card = (await client.post(f"{BOARD}/columns/col-backlog/cards", json={"title": "Old work"})).json()
    await client.patch(f"{BOARD}/cards/{card['id']}/move", json={"column_id": "col-progress"})
    await client.patch(f"{BOARD}/cards/card-7/move", json={"column_id": "col-review"})

    # Backdate: created 20 days ago, moved to In Progress 10 days ago, untouched since.
    created, moved = ago(20), ago(10)
    connection = connect_database(database_path)
    with connection:
        connection.execute(
            "UPDATE cards SET created_at = ?, updated_at = ? WHERE id = ?", (created, moved, card["id"])
        )
        connection.execute(
            "UPDATE card_moves SET moved_at = ? WHERE card_id = ? AND from_column_id IS NULL",
            (created, card["id"]),
        )
        connection.execute(
            "UPDATE card_moves SET moved_at = ? WHERE card_id = ? AND from_column_id IS NOT NULL",
            (moved, card["id"]),
        )
    connection.close()

    data = await reports(client, days=30)

    assert data["flow"]["reopened"] == 1
    backlog = data["flow"]["time_in_column"][0]
    assert (backlog["stays"], backlog["average_days"]) == (1, 10.0)
    assert data["aging"]["buckets"][1] == {"label": "1-4 weeks", "count": 1}
    assert [(item["id"], item["days"]) for item in data["aging"]["stale"]] == []

    # Every earlier point holds only the backdated card (the seed cards were created today).
    for point in data["flow"]["cumulative"][:-1]:
        end = point["date"] + "T00:00:00Z"
        expected = [0] * 5
        if created <= end < moved:
            expected[0] = 1
        elif end >= moved:
            expected[2] = 1
        assert point["counts"] == expected, point


async def test_reports_flag_stale_cards(client, database_path):
    connection = connect_database(database_path)
    with connection:
        connection.execute("UPDATE cards SET updated_at = ? WHERE id = 'card-3'", (ago(20),))
    connection.close()
    stale = (await reports(client))["aging"]["stale"]
    assert [(item["id"], item["days"]) for item in stale] == [("card-3", 20)]


async def test_reports_access(client, register, shared_with):
    viewer = await shared_with("viewer1", "viewer")
    assert (await viewer.get(f"{BOARD}/reports")).status_code == 200
    outsider = await register("outsider")
    assert (await outsider.get(f"{BOARD}/reports")).status_code == 404
    assert (await client.get(f"{BOARD}/reports", params={"days": 3})).status_code == 422

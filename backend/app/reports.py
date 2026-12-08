"""Board reports, computed on request from cards, card_moves, comments, and activity.

"Done" is the board's last column and "review" the one before it, as for review_at/done_at.
"""

from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from statistics import median
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel

from app.auth import Connection, CurrentUser, User
from app.board_api import Priority, require_role
from app.database import utc_now

router = APIRouter(prefix="/api/boards", tags=["reports"])

PRIORITY_ORDER = ("urgent", "high", "medium", "low")
STALE_DAYS = 14
AGE_BUCKETS = ((7, "Under 1 week"), (30, "1-4 weeks"), (90, "1-3 months"), (None, "Over 3 months"))


class CardRef(BaseModel):
    id: str
    title: str
    column_title: str
    assignee_id: str | None
    priority: Priority | None
    due_date: str | None
    days: int | None = None


class ColumnCount(BaseModel):
    id: str
    title: str
    count: int


class Snapshot(BaseModel):
    total: int
    open: int
    done: int
    columns: list[ColumnCount]
    open_by_priority: dict[str, int]


class WorkloadRow(BaseModel):
    user: User | None
    open: int
    high_priority: int
    overdue: int


class DueHealth(BaseModel):
    overdue: int
    due_this_week: int
    later: int
    no_date: int
    overdue_cards: list[CardRef]


class WeekCount(BaseModel):
    week_start: str
    count: int


class Durations(BaseModel):
    count: int
    median_days: float | None
    p85_days: float | None


class GroupDuration(BaseModel):
    key: str
    user: User | None = None
    count: int
    median_days: float | None


class CycleTime(BaseModel):
    completed: int
    missing_done_time: int
    lead: Durations
    review: Durations
    by_priority: list[GroupDuration]
    by_assignee: list[GroupDuration]


class Bucket(BaseModel):
    label: str
    count: int


class Aging(BaseModel):
    buckets: list[Bucket]
    stale: list[CardRef]


class LabelRow(BaseModel):
    label: str
    open: int
    done: int
    median_cycle_days: float | None


class UserCount(BaseModel):
    user: User | None
    count: int


class DiscussedCard(BaseModel):
    id: str
    title: str
    comments: int


class Collaboration(BaseModel):
    activity: list[UserCount]
    most_discussed: list[DiscussedCard]


class ColumnTime(BaseModel):
    id: str
    title: str
    stays: int
    average_days: float | None


class FlowPoint(BaseModel):
    date: str
    counts: list[int]


class Flow(BaseModel):
    time_in_column: list[ColumnTime]
    reopened: int
    completed_by: list[UserCount]
    cumulative: list[FlowPoint]


class BoardReports(BaseModel):
    generated_at: str
    days: int
    since: str
    review_column_id: str | None
    done_column_id: str
    snapshot: Snapshot
    workload: list[WorkloadRow]
    due: DueHealth
    throughput: list[WeekCount]
    cycle_time: CycleTime
    review_queue: list[CardRef]
    aging: Aging
    labels: list[LabelRow]
    collaboration: Collaboration
    flow: Flow


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value)


def days_between(start: str, end: str) -> float:
    return (parse_time(end) - parse_time(start)).total_seconds() / 86_400


def durations(values: list[float]) -> Durations:
    if not values:
        return Durations(count=0, median_days=None, p85_days=None)
    ordered = sorted(values)
    p85 = ordered[math.ceil(0.85 * len(ordered)) - 1]
    return Durations(count=len(values), median_days=round(median(values), 1), p85_days=round(p85, 1))


def median_or_none(values: list[float]) -> float | None:
    return round(median(values), 1) if values else None


@router.get("/{board_id}/reports", response_model=BoardReports)
def board_reports(
    board_id: str,
    user: CurrentUser,
    connection: Connection,
    days: Annotated[int, Query(ge=7, le=365)] = 90,
) -> BoardReports:
    require_role(connection, board_id, user.id)
    now_text = utc_now()
    now = parse_time(now_text)
    since_time = now - timedelta(days=days)
    since = since_time.isoformat(timespec="seconds").replace("+00:00", "Z")
    today = date.today()

    columns = connection.execute(
        "SELECT id, title FROM columns WHERE board_id = ? ORDER BY position", (board_id,)
    ).fetchall()
    column_titles = {column["id"]: column["title"] for column in columns}
    done_id = columns[-1]["id"]
    review_id = columns[-2]["id"] if len(columns) > 1 else None

    cards = connection.execute(
        """
        SELECT cards.* FROM cards JOIN columns ON columns.id = cards.column_id
        WHERE columns.board_id = ? ORDER BY columns.position, cards.position
        """,
        (board_id,),
    ).fetchall()
    users = {
        row["id"]: User(**dict(row))
        for row in connection.execute("SELECT id, username, display_name FROM users")
    }
    members = [
        users[row["user_id"]]
        for row in connection.execute(
            """
            SELECT user_id FROM board_members JOIN users ON users.id = board_members.user_id
            WHERE board_id = ? ORDER BY users.display_name
            """,
            (board_id,),
        )
    ]

    def ref(card, days_value: float | None = None) -> CardRef:
        return CardRef(
            id=card["id"],
            title=card["title"],
            column_title=column_titles[card["column_id"]],
            assignee_id=card["assignee_id"],
            priority=card["priority"],
            due_date=card["due_date"],
            days=None if days_value is None else math.floor(days_value),
        )

    open_cards = [card for card in cards if card["column_id"] != done_id]
    done_cards = [card for card in cards if card["column_id"] == done_id]

    def is_overdue(card) -> bool:
        return card["due_date"] is not None and date.fromisoformat(card["due_date"]) < today

    # 1. Snapshot
    column_counts = Counter(card["column_id"] for card in cards)
    priorities = Counter(card["priority"] or "none" for card in open_cards)
    snapshot = Snapshot(
        total=len(cards),
        open=len(open_cards),
        done=len(done_cards),
        columns=[
            ColumnCount(id=column["id"], title=column["title"], count=column_counts[column["id"]])
            for column in columns
        ],
        open_by_priority={key: priorities[key] for key in (*PRIORITY_ORDER, "none")},
    )

    # 2. Workload
    def workload_row(owner: User | None, owned: list) -> WorkloadRow:
        return WorkloadRow(
            user=owner,
            open=len(owned),
            high_priority=sum(card["priority"] in ("urgent", "high") for card in owned),
            overdue=sum(is_overdue(card) for card in owned),
        )

    by_assignee = defaultdict(list)
    for card in open_cards:
        by_assignee[card["assignee_id"]].append(card)
    workload = sorted(
        (workload_row(member, by_assignee[member.id]) for member in members),
        key=lambda row: -row.open,
    )
    workload.append(workload_row(None, by_assignee[None]))

    # 3. Due date health
    week_end = today + timedelta(days=6)
    due_dates = [
        (card, date.fromisoformat(card["due_date"]) if card["due_date"] else None) for card in open_cards
    ]
    overdue = sorted(
        ((card, due) for card, due in due_dates if due and due < today), key=lambda item: item[1]
    )
    due = DueHealth(
        overdue=len(overdue),
        due_this_week=sum(1 for _, due in due_dates if due and today <= due <= week_end),
        later=sum(1 for _, due in due_dates if due and due > week_end),
        no_date=sum(1 for _, due in due_dates if due is None),
        overdue_cards=[ref(card, (today - due).days) for card, due in overdue],
    )

    # 4. Throughput: Monday-based weeks covering the period, oldest first.
    week_count = math.ceil(days / 7)
    current_week = today - timedelta(days=today.weekday())
    week_starts = [current_week - timedelta(weeks=week_count - 1 - index) for index in range(week_count)]
    finished = Counter()
    for card in done_cards:
        if card["done_at"]:
            finished_on = parse_time(card["done_at"]).date()
            finished[finished_on - timedelta(days=finished_on.weekday())] += 1
    throughput = [WeekCount(week_start=start.isoformat(), count=finished[start]) for start in week_starts]

    # 5. Cycle time, over cards finished in the period.
    completed = [card for card in done_cards if card["done_at"] and card["done_at"] >= since]
    lead_days = {card["id"]: days_between(card["created_at"], card["done_at"]) for card in completed}

    def grouped(key_of) -> dict[str, list[float]]:
        groups = defaultdict(list)
        for card in completed:
            groups[key_of(card)].append(lead_days[card["id"]])
        return groups

    priority_groups = grouped(lambda card: card["priority"] or "none")
    assignee_groups = grouped(lambda card: card["assignee_id"] or "")
    cycle_time = CycleTime(
        completed=len(completed),
        missing_done_time=sum(1 for card in done_cards if not card["done_at"]),
        lead=durations(list(lead_days.values())),
        review=durations(
            [days_between(card["review_at"], card["done_at"]) for card in completed if card["review_at"]]
        ),
        by_priority=[
            GroupDuration(key=key, count=len(priority_groups[key]), median_days=median_or_none(priority_groups[key]))
            for key in (*PRIORITY_ORDER, "none")
            if priority_groups[key]
        ],
        by_assignee=[
            GroupDuration(key=key, user=users.get(key), count=len(values), median_days=median_or_none(values))
            for key, values in sorted(assignee_groups.items(), key=lambda item: -len(item[1]))
        ],
    )

    # 6. Review queue, longest waiting first.
    in_review = [card for card in cards if card["column_id"] == review_id]
    in_review.sort(key=lambda card: card["review_at"] or "~")
    review_queue = [
        ref(card, days_between(card["review_at"], now_text) if card["review_at"] else None)
        for card in in_review
    ]

    # 7. Aging and stale work
    ages = [days_between(card["created_at"], now_text) for card in open_cards]
    buckets, lower = [], 0
    for upper, label in AGE_BUCKETS:
        buckets.append(
            Bucket(label=label, count=sum(1 for age in ages if age >= lower and (upper is None or age < upper)))
        )
        lower = upper
    idle = [(card, days_between(card["updated_at"], now_text)) for card in open_cards]
    stale = sorted(((card, value) for card, value in idle if value >= STALE_DAYS), key=lambda item: -item[1])
    aging = Aging(buckets=buckets, stale=[ref(card, value) for card, value in stale])

    # 8. Labels
    label_counts: dict[str, Counter] = defaultdict(Counter)
    label_cycles: dict[str, list[float]] = defaultdict(list)
    for card in cards:
        for label in json.loads(card["labels"]):
            label_counts[label]["done" if card["column_id"] == done_id else "open"] += 1
            if card["id"] in lead_days:
                label_cycles[label].append(lead_days[card["id"]])
    labels = sorted(
        (
            LabelRow(
                label=label,
                open=counts["open"],
                done=counts["done"],
                median_cycle_days=median_or_none(label_cycles[label]),
            )
            for label, counts in label_counts.items()
        ),
        key=lambda row: (-(row.open + row.done), row.label.lower()),
    )

    # 9. Collaboration
    activity_rows = connection.execute(
        """
        SELECT user_id, COUNT(*) AS count FROM activity
        WHERE board_id = ? AND created_at >= ? GROUP BY user_id ORDER BY count DESC
        """,
        (board_id, since),
    ).fetchall()
    discussed_rows = connection.execute(
        """
        SELECT cards.id, cards.title, COUNT(*) AS comments
        FROM comments JOIN cards ON cards.id = comments.card_id
        JOIN columns ON columns.id = cards.column_id
        WHERE columns.board_id = ? AND comments.created_at >= ?
        GROUP BY cards.id ORDER BY comments DESC, cards.title LIMIT 5
        """,
        (board_id, since),
    ).fetchall()
    collaboration = Collaboration(
        activity=[UserCount(user=users.get(row["user_id"]), count=row["count"]) for row in activity_rows],
        most_discussed=[DiscussedCard(**dict(row)) for row in discussed_rows],
    )

    flow = build_flow(connection, board_id, columns, cards, users, since, now, week_starts)

    return BoardReports(
        generated_at=now_text,
        days=days,
        since=since,
        review_column_id=review_id,
        done_column_id=done_id,
        snapshot=snapshot,
        workload=workload,
        due=due,
        throughput=throughput,
        cycle_time=cycle_time,
        review_queue=review_queue,
        aging=aging,
        labels=labels,
        collaboration=collaboration,
        flow=flow,
    )


def build_flow(connection, board_id, columns, cards, users, since, now, week_starts) -> Flow:
    """Reports from card_moves. Cards created before move history began have no moves."""
    done_id = columns[-1]["id"]
    moves = defaultdict(list)
    for row in connection.execute(
        """
        SELECT card_moves.* FROM card_moves
        JOIN cards ON cards.id = card_moves.card_id
        JOIN columns ON columns.id = cards.column_id
        WHERE columns.board_id = ? ORDER BY card_moves.id
        """,
        (board_id,),
    ):
        moves[row["card_id"]].append(row)

    # Completed stays: from entering a column to leaving it, for stays ending in the period.
    stays = defaultdict(list)
    reopened = 0
    completed_by = Counter()
    for card_moves in moves.values():
        for entered, left in zip(card_moves, card_moves[1:]):
            if left["moved_at"] >= since and entered["to_column_id"]:
                stays[entered["to_column_id"]].append(days_between(entered["moved_at"], left["moved_at"]))
        for move in card_moves:
            if move["moved_at"] < since or move["from_column_id"] is None:
                continue
            if move["from_column_id"] == done_id:
                reopened += 1
            if move["to_column_id"] == done_id:
                completed_by[move["user_id"]] += 1

    # Cumulative flow: each card's column at the end of each week (or now, for this week).
    # Before a card's first recorded move it was in that move's source column;
    # with no moves at all, it has always been in its current column.
    column_index = {column["id"]: index for index, column in enumerate(columns)}
    cumulative = []
    for start in week_starts:
        end = min(
            datetime.combine(start + timedelta(days=7), datetime.min.time(), timezone.utc), now
        )
        stamp = end.isoformat(timespec="seconds").replace("+00:00", "Z")
        counts = [0] * len(columns)
        for card in cards:
            if card["created_at"] > stamp:
                continue
            history = moves.get(card["id"], [])
            past = [move for move in history if move["moved_at"] <= stamp]
            future = [move for move in history if move["moved_at"] > stamp]
            if past:
                column_id = past[-1]["to_column_id"]
            elif future:
                column_id = future[0]["from_column_id"]
            else:
                column_id = card["column_id"]
            if column_id in column_index:
                counts[column_index[column_id]] += 1
        cumulative.append(FlowPoint(date=end.date().isoformat(), counts=counts))

    return Flow(
        time_in_column=[
            ColumnTime(
                id=column["id"],
                title=column["title"],
                stays=len(stays[column["id"]]),
                average_days=round(sum(stays[column["id"]]) / len(stays[column["id"]]), 1)
                if stays[column["id"]]
                else None,
            )
            for column in columns[:-1]
        ],
        reopened=reopened,
        completed_by=[
            UserCount(user=users.get(user_id), count=count) for user_id, count in completed_by.most_common()
        ],
        cumulative=cumulative,
    )

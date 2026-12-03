import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

SCHEMA_VERSION = 1

SCHEMA_STATEMENTS = (
    """
    CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE columns (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK (position >= 0),
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        UNIQUE (board_id, position)
    )
    """,
    """
    CREATE TABLE cards (
        id TEXT PRIMARY KEY,
        column_id TEXT NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK (position >= 0),
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        details TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (column_id, position)
    )
    """,
    """
    CREATE TABLE conversations (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK (position >= 0),
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (conversation_id, position)
    )
    """,
)

COLUMNS = (
    ("col-backlog", 0, "Backlog"),
    ("col-discovery", 1, "Discovery"),
    ("col-progress", 2, "In Progress"),
    ("col-review", 3, "Review"),
    ("col-done", 4, "Done"),
)

CARDS = (
    ("card-1", "col-backlog", 0, "Align roadmap themes", "Draft quarterly themes with impact statements and metrics."),
    ("card-2", "col-backlog", 1, "Gather customer signals", "Review support tags, sales notes, and churn feedback."),
    ("card-3", "col-discovery", 0, "Prototype analytics view", "Sketch initial dashboard layout and key drill-downs."),
    ("card-4", "col-progress", 0, "Refine status language", "Standardize column labels and tone across the board."),
    ("card-5", "col-progress", 1, "Design card layout", "Add hierarchy and spacing for scanning dense lists."),
    ("card-6", "col-review", 0, "QA micro-interactions", "Verify hover, focus, and loading states."),
    ("card-7", "col-done", 0, "Ship marketing page", "Final copy approved and asset pack delivered."),
    ("card-8", "col-done", 1, "Close onboarding sprint", "Document release notes and share internally."),
)


def get_database_path() -> Path:
    configured_path = os.environ.get("DATABASE_PATH")
    if configured_path:
        return Path(configured_path).expanduser().resolve()
    return Path(__file__).resolve().parents[2] / "data" / "kanban.sqlite3"


def connect_database(path: Path | None = None) -> sqlite3.Connection:
    database_path = path or get_database_path()
    connection = sqlite3.connect(database_path, timeout=5, check_same_thread=False)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    return connection


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace(
        "+00:00", "Z"
    )


def initialize_database(path: Path | None = None) -> None:
    database_path = path or get_database_path()
    database_path.parent.mkdir(parents=True, exist_ok=True)
    connection = connect_database(database_path)

    try:
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        if version == SCHEMA_VERSION:
            return
        if version != 0:
            raise RuntimeError(
                f"Unsupported database schema version {version}; "
                f"expected {SCHEMA_VERSION}."
            )

        connection.execute("BEGIN IMMEDIATE")
        try:
            for statement in SCHEMA_STATEMENTS:
                connection.execute(statement)

            now = utc_now()
            connection.execute(
                "INSERT INTO users (id, username, created_at) VALUES (?, ?, ?)",
                ("user-1", "user", now),
            )
            connection.execute(
                """
                INSERT INTO boards (id, user_id, title, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                ("board-1", "user-1", "Project Board", now, now),
            )
            connection.executemany(
                """
                INSERT INTO columns (id, board_id, position, title)
                VALUES (?, 'board-1', ?, ?)
                """,
                COLUMNS,
            )
            connection.executemany(
                """
                INSERT INTO cards (
                    id, column_id, position, title, details, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                [(*card, now, now) for card in CARDS],
            )
            connection.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
            connection.commit()
        finally:
            if connection.in_transaction:
                connection.rollback()
    finally:
        connection.close()


@contextmanager
def transaction(connection: sqlite3.Connection) -> Iterator[None]:
    connection.execute("BEGIN IMMEDIATE")
    try:
        yield
        connection.commit()
    finally:
        if connection.in_transaction:
            connection.rollback()

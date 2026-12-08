import hashlib
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterator

DEFAULT_COLUMN_TITLES = ("Backlog", "Discovery", "In Progress", "Review", "Done")

V1_SCHEMA = (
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

V1_COLUMNS = (
    ("col-backlog", 0, "Backlog"),
    ("col-discovery", 1, "Discovery"),
    ("col-progress", 2, "In Progress"),
    ("col-review", 3, "Review"),
    ("col-done", 4, "Done"),
)

V1_CARDS = (
    ("card-1", "col-backlog", 0, "Align roadmap themes", "Draft quarterly themes with impact statements and metrics."),
    ("card-2", "col-backlog", 1, "Gather customer signals", "Review support tags, sales notes, and churn feedback."),
    ("card-3", "col-discovery", 0, "Prototype analytics view", "Sketch initial dashboard layout and key drill-downs."),
    ("card-4", "col-progress", 0, "Refine status language", "Standardize column labels and tone across the board."),
    ("card-5", "col-progress", 1, "Design card layout", "Add hierarchy and spacing for scanning dense lists."),
    ("card-6", "col-review", 0, "QA micro-interactions", "Verify hover, focus, and loading states."),
    ("card-7", "col-done", 0, "Ship marketing page", "Final copy approved and asset pack delivered."),
    ("card-8", "col-done", 1, "Close onboarding sprint", "Document release notes and share internally."),
)

DEMO_PASSWORD = "password"


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    _, salt, digest = stored.split("$")
    candidate = hashlib.scrypt(
        password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1
    )
    return secrets.compare_digest(candidate.hex(), digest)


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


def migrate_v1(connection: sqlite3.Connection) -> None:
    """Original single-board schema with the demo user and board."""
    for statement in V1_SCHEMA:
        connection.execute(statement)
    now = utc_now()
    connection.execute(
        "INSERT INTO users (id, username, created_at) VALUES ('user-1', 'user', ?)",
        (now,),
    )
    connection.execute(
        """
        INSERT INTO boards (id, user_id, title, created_at, updated_at)
        VALUES ('board-1', 'user-1', 'Project Board', ?, ?)
        """,
        (now, now),
    )
    connection.executemany(
        "INSERT INTO columns (id, board_id, position, title) VALUES (?, 'board-1', ?, ?)",
        V1_COLUMNS,
    )
    connection.executemany(
        """
        INSERT INTO cards (id, column_id, position, title, details, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        [(*card, now, now) for card in V1_CARDS],
    )


def migrate_v2(connection: sqlite3.Connection) -> None:
    """Accounts, sessions, shared boards, richer cards, comments, and activity."""
    connection.execute("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''")
    connection.execute("ALTER TABLE users ADD COLUMN password_hash TEXT")
    connection.execute("UPDATE users SET display_name = username WHERE display_name = ''")
    connection.execute(
        "UPDATE users SET password_hash = ? WHERE username = 'user' AND password_hash IS NULL",
        (hash_password(DEMO_PASSWORD),),
    )

    # Boards lose the one-board-per-user constraint; ownership moves to board_members.
    connection.execute(
        """
        CREATE TABLE boards_v2 (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL CHECK (length(trim(title)) > 0),
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE board_members (
            board_id TEXT NOT NULL REFERENCES boards_v2(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
            created_at TEXT NOT NULL,
            PRIMARY KEY (board_id, user_id)
        )
        """
    )
    connection.execute(
        """
        INSERT INTO boards_v2 (id, title, created_at, updated_at)
        SELECT id, title, created_at, updated_at FROM boards
        """
    )
    connection.execute(
        """
        INSERT INTO board_members (board_id, user_id, role, created_at)
        SELECT id, user_id, 'owner', created_at FROM boards
        """
    )
    # Conversations become per user; existing history belongs to the board owner.
    connection.execute(
        "ALTER TABLE conversations ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE"
    )
    connection.execute(
        "UPDATE conversations SET user_id = (SELECT user_id FROM boards WHERE boards.id = conversations.board_id)"
    )
    connection.execute("DROP TABLE boards")
    connection.execute("ALTER TABLE boards_v2 RENAME TO boards")

    connection.execute("ALTER TABLE cards ADD COLUMN priority TEXT CHECK (priority IN ('low', 'medium', 'high', 'urgent'))")
    connection.execute("ALTER TABLE cards ADD COLUMN due_date TEXT")
    connection.execute(
        "ALTER TABLE cards ADD COLUMN assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL"
    )
    connection.execute("ALTER TABLE cards ADD COLUMN labels TEXT NOT NULL DEFAULT '[]'")

    connection.execute(
        """
        CREATE TABLE sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE comments (
            id TEXT PRIMARY KEY,
            card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            body TEXT NOT NULL CHECK (length(trim(body)) > 0),
            created_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE activity (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
            user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    connection.execute("CREATE INDEX board_members_user ON board_members (user_id)")
    connection.execute("CREATE INDEX comments_card ON comments (card_id, created_at)")
    connection.execute("CREATE INDEX activity_board ON activity (board_id, id)")
    connection.execute("CREATE INDEX conversations_board_user ON conversations (board_id, user_id)")


def migrate_v3(connection: sqlite3.Connection) -> None:
    """Per-user notifications for shares, role changes, assignments, and comments."""
    connection.execute(
        """
        CREATE TABLE notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
            card_id TEXT REFERENCES cards(id) ON DELETE SET NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL,
            read_at TEXT
        )
        """
    )
    connection.execute("CREATE INDEX notifications_user ON notifications (user_id, id)")


def migrate_v4(connection: sqlite3.Connection) -> None:
    """When a card last entered the review (second-to-last) and done (last) columns."""
    connection.execute("ALTER TABLE cards ADD COLUMN review_at TEXT")
    connection.execute("ALTER TABLE cards ADD COLUMN done_at TEXT")


def migrate_v5(connection: sqlite3.Connection) -> None:
    """History of card column changes, for flow reports. Creating a card counts as a move."""
    connection.execute(
        """
        CREATE TABLE card_moves (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
            from_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL,
            to_column_id TEXT REFERENCES columns(id) ON DELETE SET NULL,
            user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            moved_at TEXT NOT NULL
        )
        """
    )
    connection.execute("CREATE INDEX card_moves_card ON card_moves (card_id, id)")


MIGRATIONS: tuple[Callable[[sqlite3.Connection], None], ...] = (
    migrate_v1,
    migrate_v2,
    migrate_v3,
    migrate_v4,
    migrate_v5,
)
SCHEMA_VERSION = len(MIGRATIONS)


def initialize_database(path: Path | None = None) -> None:
    database_path = path or get_database_path()
    database_path.parent.mkdir(parents=True, exist_ok=True)
    connection = connect_database(database_path)

    try:
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise RuntimeError(
                f"Unsupported database schema version {version}; "
                f"expected at most {SCHEMA_VERSION}."
            )
        # Table rebuilds in migrations require foreign keys off; it cannot be
        # changed inside a transaction, so toggle it around the whole upgrade.
        connection.execute("PRAGMA foreign_keys = OFF")
        for number, migrate in enumerate(MIGRATIONS[version:], start=version + 1):
            connection.execute("BEGIN IMMEDIATE")
            try:
                migrate(connection)
                violations = connection.execute("PRAGMA foreign_key_check").fetchall()
                if violations:
                    raise RuntimeError(f"Migration {number} broke foreign keys.")
                connection.execute(f"PRAGMA user_version = {number}")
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

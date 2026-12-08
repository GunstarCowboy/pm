import sqlite3

import pytest

from app.database import (
    SCHEMA_VERSION,
    V1_SCHEMA,
    connect_database,
    hash_password,
    initialize_database,
    migrate_v1,
    verify_password,
)


def test_initializes_and_seeds_database_idempotently(tmp_path):
    database_path = tmp_path / "data" / "kanban.sqlite3"

    initialize_database(database_path)
    initialize_database(database_path)

    connection = connect_database(database_path)
    try:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert connection.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 1
        assert connection.execute("SELECT COUNT(*) FROM boards").fetchone()[0] == 1
        assert connection.execute("SELECT COUNT(*) FROM columns").fetchone()[0] == 5
        assert connection.execute("SELECT COUNT(*) FROM cards").fetchone()[0] == 8
        member = connection.execute("SELECT * FROM board_members").fetchone()
        assert (member["board_id"], member["user_id"], member["role"]) == ("board-1", "user-1", "owner")
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
    finally:
        connection.close()


def test_upgrades_existing_v1_database_without_losing_data(tmp_path):
    database_path = tmp_path / "kanban.sqlite3"
    legacy = sqlite3.connect(database_path)
    legacy.row_factory = sqlite3.Row
    migrate_v1(legacy)
    legacy.execute("UPDATE cards SET title = 'Edited before upgrade' WHERE id = 'card-1'")
    legacy.execute(
        "INSERT INTO conversations (id, board_id, created_at, updated_at) VALUES ('c1', 'board-1', 'now', 'now')"
    )
    legacy.execute(
        "INSERT INTO messages (id, conversation_id, position, role, content, created_at) "
        "VALUES ('m1', 'c1', 0, 'user', 'hello', 'now')"
    )
    legacy.execute("PRAGMA user_version = 1")
    legacy.commit()
    legacy.close()

    initialize_database(database_path)

    connection = connect_database(database_path)
    try:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert connection.execute("SELECT title FROM cards WHERE id = 'card-1'").fetchone()[0] == "Edited before upgrade"
        assert connection.execute("SELECT user_id FROM conversations WHERE id = 'c1'").fetchone()[0] == "user-1"
        assert connection.execute("SELECT content FROM messages").fetchone()[0] == "hello"
        user = connection.execute("SELECT * FROM users WHERE id = 'user-1'").fetchone()
        assert user["display_name"] == "user"
        assert verify_password("password", user["password_hash"])
        card = connection.execute("SELECT labels, priority FROM cards WHERE id = 'card-2'").fetchone()
        assert (card["labels"], card["priority"]) == ("[]", None)
        # Cascades still work through the rebuilt boards table.
        connection.execute("DELETE FROM boards WHERE id = 'board-1'")
        assert connection.execute("SELECT COUNT(*) FROM cards").fetchone()[0] == 0
        assert connection.execute("SELECT COUNT(*) FROM board_members").fetchone()[0] == 0
    finally:
        connection.close()


def test_refuses_a_newer_schema_version(tmp_path):
    database_path = tmp_path / "kanban.sqlite3"
    connection = sqlite3.connect(database_path)
    connection.execute(f"PRAGMA user_version = {SCHEMA_VERSION + 1}")
    connection.close()

    with pytest.raises(RuntimeError, match="Unsupported database schema version"):
        initialize_database(database_path)


def test_failed_migration_leaves_previous_version(tmp_path, monkeypatch):
    database_path = tmp_path / "kanban.sqlite3"

    def broken(connection):
        connection.execute("CREATE TABLE half_done (id TEXT)")
        raise RuntimeError("boom")

    monkeypatch.setattr("app.database.MIGRATIONS", (migrate_v1, broken))
    with pytest.raises(RuntimeError, match="boom"):
        initialize_database(database_path)

    connection = connect_database(database_path)
    try:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 1
        tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master")}
        assert "half_done" not in tables
        assert len(V1_SCHEMA) <= len(tables)
    finally:
        connection.close()


def test_password_hashes_are_salted_and_verifiable():
    first, second = hash_password("correct horse"), hash_password("correct horse")
    assert first != second
    assert verify_password("correct horse", first)
    assert not verify_password("wrong", first)

# Database Proposal

## Status

Approved and implemented in Part 6.

## Storage

Use SQLite in a local data directory, with the database path configurable by `DATABASE_PATH`. The start scripts mount the repository's `data/` folder at `/data` in Docker and use `/data/kanban.sqlite3`, so replacing the container does not erase board data. Enable SQLite foreign keys on every connection and use transactions for board mutations.

The JSON Schema in [database-schema.json](./database-schema.json) describes a logical snapshot of the normalized records. It is not the API response shape or executable SQL. The API can map the normalized rows to the frontend board model (`columns` with ordered `cardIds`, plus a `cards` map).

## Proposed Tables

- **users**: `id` primary key, unique `username`, `created_at`. The MVP seeds the `user` account. Do not store the hardcoded demo password in plaintext or in this database.
- **boards**: `id` primary key, `user_id` foreign key to `users`, `title`, `created_at`, `updated_at`. A unique constraint on `user_id` enforces one board per user.
- **columns**: `id` primary key, `board_id` foreign key to `boards`, `position`, `title`. Enforce unique `(board_id, position)` and non-negative positions.
- **cards**: `id` primary key, `column_id` foreign key to `columns`, `position`, `title`, `details`, `created_at`, `updated_at`. Enforce unique `(column_id, position)` and non-negative positions.
- **conversations**: `id` primary key, `board_id` foreign key to `boards`, `created_at`, `updated_at`.
- **messages**: `id` primary key, `conversation_id` foreign key to `conversations`, `position`, `role`, `content`, `created_at`. Restrict `role` to `user` or `assistant`; use the position to preserve conversation order.

Use cascading deletes from user to board and from board to its columns and conversations; cascade cards from columns and messages from conversations. Every board read or write must be scoped through the owning user. Card ordering is represented by `position`; moving a card updates source and destination positions in one transaction.

## Board Rules and Seed Data

- Seed exactly five columns, with positions `0` through `4`, for each new board.
- Columns can be renamed, but the MVP does not create, delete, reorder, or move columns.
- Cards can be created, edited, deleted, reordered, and moved between the board's columns.
- Store IDs as text to support the current frontend identifiers and future generated IDs.
- Conversations and messages are stored per board; an empty conversation/message set is valid.

The database constraints enforce key relationships and unique positions. The backend additionally validates the five-column rule and that card moves stay within the same user's board.

## Initialization and Migrations

Create the database file and parent directory when missing, then initialize the tables and seed the MVP user and demo board once. Use SQLite's `PRAGMA user_version` for a small, ordered set of SQL migrations. Apply each migration in a transaction and only advance the version after it succeeds; never drop and recreate an existing database during startup.

The backend currently initializes schema version 1 during FastAPI startup, seeds the demo user/board, and refuses an unknown schema version rather than overwriting the database.

## Board API

- `GET /api/users/{user_id}/board` reads the user's board.
- `PATCH /api/users/{user_id}/board/columns/{column_id}` renames a column with `{"title":"..."}`.
- `POST /api/users/{user_id}/board/columns/{column_id}/cards` creates a card with `{"title":"...","details":"..."}`.
- `PATCH /api/users/{user_id}/board/cards/{card_id}` updates a card's title and/or details.
- `DELETE /api/users/{user_id}/board/cards/{card_id}` deletes a card.
- `PATCH /api/users/{user_id}/board/cards/{card_id}/move` moves or reorders a card with `{"column_id":"...","position":0}`; omit `position` to append.
- `GET /api/users/{user_id}/board/chat` returns the board's stored conversation as `[{"role":"user"|"assistant","content":"..."}]`, oldest first.
- `POST /api/users/{user_id}/board/chat` sends `{"question":"..."}` to the AI, applies any card changes it returns in one transaction, stores the question and answer, and returns `{"response":"...","board":{...}}`.

The board response preserves the frontend model by returning ordered columns with `cardIds` and a card map keyed by ID. Unknown users, boards, columns, and cards return `404`; invalid request data or positions return `422`.

## Authentication Boundary

The current sign-in is a client-side demo gate, not server-side authentication. It must not be treated as an authorization boundary for API access. The MVP backend can seed a single user for local use, but real multi-user support requires server-validated authentication and deriving the user identity from the authenticated request rather than trusting a user ID supplied by the browser.

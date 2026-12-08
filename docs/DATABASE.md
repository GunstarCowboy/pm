# Database and API

## Status

Schema version 5 (v2 added accounts and sharing in Part 11; v3 added notifications; v4 added card review/done times; v5 added card move history). Version 1 (one board per user, Part 6) is described by the historical snapshot in [database-schema.json](./database-schema.json).

## Storage

SQLite at `DATABASE_PATH` (default `data/kanban.sqlite3`; `/data/kanban.sqlite3` in Docker via the start scripts' bind mount). Every connection enables foreign keys and a 5 s busy timeout. Writes go through the `transaction()` helper (`BEGIN IMMEDIATE`).

## Tables (v2)

- **users**: `id`, unique `username` (lowercase, 3-32 of `a-z0-9._-`), `display_name`, `password_hash` (scrypt, salted), `created_at`.
- **sessions**: `token_hash` (SHA-256 of the cookie token), `user_id`, `created_at`, `expires_at` (30 days). Expired rows are pruned on login.
- **boards**: `id`, `title`, `description`, `created_at`, `updated_at` (bumped by every logged change).
- **board_members**: `(board_id, user_id)` primary key, `role` in `owner | editor | viewer`. Each board has exactly one owner, enforced by the API.
- **columns**: `id`, `board_id`, `position`, `title`; unique `(board_id, position)`. Positions may have gaps after deletes; order is by position.
- **cards**: `id`, `column_id`, `position`, `title`, `details`, `priority` (`low | medium | high | urgent` or null), `due_date` (ISO date or null), `assignee_id` (a board member or null), `labels` (JSON array text), `review_at` / `done_at` (when the card last entered the board's second-to-last / last column; entering review clears `done_at`, entering an earlier column clears both), timestamps; unique `(column_id, position)`. Card order is always written through `save_order`.
- **card_moves**: autoincrement `id`, `card_id`, `from_column_id` (null when the card was created), `to_column_id`, `user_id` (who made the change), `moved_at`. Written by `enter_column` in `board_api.py` on every card creation and column change (REST or AI); column and user references are set null on delete. History starts at v5, so older cards have none.
- **comments**: `id`, `card_id`, `user_id`, `body`, `created_at`.
- **notifications**: autoincrement `id`, `user_id` (recipient), `actor_id`, `board_id`, `card_id` (set null if the card is deleted), `message`, `created_at`, `read_at`. Created for shares, role changes, card assignments (REST or AI), and comments on a card assigned to you. Nobody is notified of their own actions.
- **activity**: autoincrement `id`, `board_id`, `user_id` (nullable), `message`, `created_at`.
- **conversations** / **messages**: AI chat history, one conversation per `(board_id, user_id)`.

Deletes cascade from boards to members, columns, cards, comments, activity, and conversations. Removing a member clears their card assignments on that board.

## Migrations

`MIGRATIONS` in `backend/app/database.py` is an ordered tuple; `PRAGMA user_version` records how many have run. A new database runs every migration (v1 creates and seeds the demo user `user` / board `board-1`; v2 sets the demo password to `password`). Each migration runs in its own transaction with foreign keys off (required for the v2 `boards` table rebuild) and must pass `PRAGMA foreign_key_check` before the version advances. A database newer than the code is refused. Never drop or recreate an existing database; add a new migration instead.

## Authentication

`POST /api/auth/login` and `/api/auth/register` set an HttpOnly, SameSite=Lax `pm_session` cookie. Changing the password signs out the user's other sessions. Every other `/api` route except `/api/health` requires it and derives the user from the session, never from the URL. The frontend sends `credentials: "include"`; CORS allows credentials only for the local dev origins.

## Roles

| Action | Owner | Editor | Viewer |
|---|---|---|---|
| View board, members, activity, comments | yes | yes | yes |
| Comment; delete own comments | yes | yes | yes |
| Edit board details, columns, cards; use the AI chat | yes | yes | no |
| Delete any comment, share, change roles, remove members, delete board | yes | no | no |
| Leave the board | no | yes | yes |

Boards the user cannot access return 404 (existence is not revealed); insufficient role returns 403.

## API

Auth and users:
- `POST /api/auth/register` `{username, password, display_name?}` creates the user and a starter board.
- `POST /api/auth/login` `{username, password}`, `POST /api/auth/logout`, `GET /api/auth/me`.
- `PATCH /api/auth/me` `{display_name?, current_password?, new_password?}`.
- `GET /api/users?q=` finds up to 10 other users by username or display-name prefix.
- `GET /api/me/notifications?limit=` returns `{unread, items}` (newest first) for boards the caller can still access. `POST /api/me/notifications/read` `{ids?}` marks those, or all, as read.
- `GET /api/me/cards` lists open cards assigned to the caller on every board they can access, with board and column titles. A card in its board's last column counts as done and is left out. Ordered by due date (undated last), then priority.

Boards (`/api/boards`):
- `GET` lists the user's boards with role, owner, member/card/done counts. `POST {title, description?}` creates one with the five default columns.
- `GET|PATCH|DELETE /{board_id}`. The board response is `{id, title, description, role, columns: [{id, title, cardIds}], cards: {id: card}, members: [...]}`.
- `GET|POST /{board_id}/members` (`POST {username, role}`), `PATCH|DELETE /{board_id}/members/{user_id}`.
- `POST /{board_id}/columns`, `PATCH|DELETE /{board_id}/columns/{column_id}` (a board keeps at least one column).
- `PATCH /{board_id}/columns/{column_id}/move` `{position}` reorders columns and returns the whole board. The last column is treated as "done" by board stats and My work.
- `POST /{board_id}/columns/{column_id}/cards`, `PATCH|DELETE /{board_id}/cards/{card_id}`. `PATCH` is partial; `null` clears optional fields.
- `PATCH /{board_id}/cards/{card_id}/move` `{column_id, position?}` returns the whole board.
- `GET|POST /{board_id}/cards/{card_id}/comments`, `DELETE .../comments/{comment_id}`.
- `GET /{board_id}/activity?limit=` (newest first, max 200).
- `GET /{board_id}/reports?days=90` (7-365) returns every board report in one response; any member may read it. See `backend/app/reports.py`.
- `GET|POST /{board_id}/chat` reads or extends the caller's private AI conversation for the board.

Invalid input returns 422, unknown IDs 404.

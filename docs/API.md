# Kanban API Guide

How to set up and maintain a Kanban board over HTTP to track a project's work. Every route is under `/api` and all bodies are JSON.

## Base URL

- Docker (`scripts/start.sh`): `http://localhost:8000`
- Local dev server: `http://127.0.0.1:8000`

`GET /api/health` returns `{"status": "ok"}` and needs no auth.

## Authentication

Auth is a session cookie, not a token header. Log in (or register) once, store the `pm_session` cookie, and send it on every later request. Sessions last 30 days. Without a valid cookie every route returns `401 {"detail": "Sign in required."}`.

```sh
BASE=http://localhost:8000
JAR=/tmp/pm-cookies.txt

# Register a new account (also signs in and creates a starter board "My first board")
curl -s -c $JAR -H 'Content-Type: application/json' \
  -d '{"username": "dev-agent", "password": "s3cret-pass", "display_name": "Dev Agent"}' \
  $BASE/api/auth/register

# Or log in to an existing account (demo account: user / password)
curl -s -c $JAR -H 'Content-Type: application/json' \
  -d '{"username": "user", "password": "password"}' \
  $BASE/api/auth/login

# Use the cookie on later requests
curl -s -b $JAR $BASE/api/auth/me
```

- Username: 3-32 characters of `a-z 0-9 . _ -` (input is lowercased). Password: at least 8 characters. Display name: 1-60 characters, defaults to the username.
- Register returns `201 {id, username, display_name}`; a taken username returns 409. Bad login returns 401.
- `POST /api/auth/logout` ends the session. `GET /api/auth/me` returns the current user.
- `PATCH /api/auth/me` `{display_name?, current_password?, new_password?}` updates the profile. Changing the password requires `current_password` and signs out all other sessions.

In Python, `requests.Session()` or `httpx.Client()` keeps the cookie automatically.

## Data model

```
Board  { id, title, description, role, columns: [Column], cards: {card_id: Card}, members: [Member] }
Column { id, title, cardIds: [card_id, ...] }        # cardIds is in display order
Card   { id, title, details, priority, due_date, assignee_id, labels, comment_count, review_at, done_at, created_at, updated_at }
Member { id, username, display_name, role }          # role: owner | editor | viewer
```

- Card order lives in `column.cardIds`; the card object has no column or position field. To find a card's column, search `columns[*].cardIds`.
- Columns are ordered left to right. **The last column counts as "done"** (used by board stats and `/api/me/cards`).
- New boards get five columns: `Backlog`, `Discovery`, `In Progress`, `Review`, `Done`. Columns can be renamed, added, reordered, and deleted.
- IDs are server-generated strings (`board-...`, `col-...`, `card-...`, `user-...`). Never invent IDs; read them from responses.
- Timestamps are UTC ISO 8601 strings ending in `Z`.

Card fields:

| Field | Type | Rules |
|---|---|---|
| `title` | string | Required, 1-200 chars after trimming |
| `details` | string | Free text, default `""` |
| `priority` | string or null | `low`, `medium`, `high`, `urgent` |
| `due_date` | string or null | `YYYY-MM-DD` |
| `assignee_id` | string or null | Must be a member's user `id` on this board |
| `labels` | string array | Up to 10 labels, 1-24 chars each, case-insensitive duplicates removed |

`review_at` and `done_at` are read-only UTC timestamps (or null) set by the server when a card is created in or moved into the board's second-to-last (review) or last (done) column. Moving back to review clears `done_at`; moving to an earlier column clears both.

## Roles

| Action | Owner | Editor | Viewer |
|---|---|---|---|
| Read board, members, activity, comments | yes | yes | yes |
| Comment; delete own comments | yes | yes | yes |
| Edit board, columns, cards; use AI chat | yes | yes | no |
| Share, change roles, remove members, delete any comment, delete board | yes | no | no |

A board you are not a member of returns 404. Insufficient role returns 403.

## Endpoints

Paths below are relative to `/api`. `{b}` is a board ID, `{c}` a column ID, `{k}` a card ID.

### Boards

| Method and path | Body | Returns |
|---|---|---|
| `GET /boards` | | List of `{id, title, description, role, owner, member_count, card_count, done_count, updated_at}`, most recently updated first |
| `POST /boards` | `{title, description?}` | 201, full Board |
| `GET /boards/{b}` | | Full Board |
| `PATCH /boards/{b}` | `{title?, description?}` | Full Board (editor+) |
| `DELETE /boards/{b}` | | 204 (owner only; deletes everything on it) |

### Columns (editor+)

| Method and path | Body | Returns |
|---|---|---|
| `POST /boards/{b}/columns` | `{title}` | 201, Column (added at the right end) |
| `PATCH /boards/{b}/columns/{c}` | `{title}` | Column |
| `PATCH /boards/{b}/columns/{c}/move` | `{position}` | Full Board. `position` is the 0-based target index |
| `DELETE /boards/{b}/columns/{c}` | | 204. Deletes the column's cards too. A board must keep at least one column (422) |

### Cards (editor+)

| Method and path | Body | Returns |
|---|---|---|
| `POST /boards/{b}/columns/{c}/cards` | `{title, details?, priority?, due_date?, assignee_id?, labels?}` | 201, Card (appended to the bottom of the column) |
| `PATCH /boards/{b}/cards/{k}` | Any subset of the card fields | Card |
| `PATCH /boards/{b}/cards/{k}/move` | `{column_id, position?}` | Full Board |
| `DELETE /boards/{b}/cards/{k}` | | 204 |

- `PATCH` is partial: only the fields you send change. Sending `null` clears `priority`, `due_date`, or `assignee_id`, and resets `details` to `""` and `labels` to `[]`. `title` cannot be null. An empty body is rejected (422).
- Move: `position` is the 0-based index in the destination column, counted after the card is taken out of its current column. Omit it to move the card to the bottom. A position beyond the end returns 422. Moving within the same column reorders.

### Comments (any member)

| Method and path | Body | Returns |
|---|---|---|
| `GET /boards/{b}/cards/{k}/comments` | | List of `{id, card_id, author, body, created_at}`, oldest first |
| `POST /boards/{b}/cards/{k}/comments` | `{body}` (1-4000 chars) | 201, Comment |
| `DELETE /boards/{b}/cards/{k}/comments/{comment_id}` | | 204 (author, or board owner) |

### Members

| Method and path | Body | Returns |
|---|---|---|
| `GET /boards/{b}/members` | | List of Member |
| `POST /boards/{b}/members` | `{username, role}` (`editor` or `viewer`, default `editor`) | 201, list of Member (owner only; 404 unknown user, 409 already a member) |
| `PATCH /boards/{b}/members/{user_id}` | `{role}` | List of Member (owner only) |
| `DELETE /boards/{b}/members/{user_id}` | | 204. Owner removes anyone else; a non-owner can remove themselves to leave. Clears that user's card assignments on the board |

The owner's own membership cannot be changed or removed (422). `GET /users?q=prefix` finds up to 10 other users by username or display name prefix.

### Activity, personal views, AI chat

| Method and path | Notes |
|---|---|
| `GET /boards/{b}/activity?limit=50` | Change log `{id, user, message, created_at}`, newest first, limit 1-200 |
| `GET /boards/{b}/reports?days=90` | All board reports for the last 7-365 days: `snapshot`, `workload`, `due`, `throughput` (Monday-based weeks), `cycle_time`, `review_queue`, `aging`, `labels`, `collaboration`, `flow`. Done is the last column and review the one before it. Flow figures use card move history, which starts at schema v5 |
| `GET /me/cards` | Open cards assigned to you on all boards: `{card, board_id, board_title, column_id, column_title}`. Cards in a board's last column are excluded. Sorted by due date (undated last), then priority |
| `GET /me/notifications?limit=30` | `{unread, items: [{id, actor, board_id, card_id, message, created_at, read}]}` |
| `POST /me/notifications/read` | `{ids?}`; omit `ids` to mark all read. Returns 204 |
| `GET /boards/{b}/chat` | Your AI chat history for the board: `[{role, content}]` |
| `POST /boards/{b}/chat` | `{question}` (editor+). An AI assistant reads the board and may create, edit, move, or delete up to 20 cards in one step. Returns `{response, board}`. Needs `ANTHROPIC_API_KEY` on the server (503 otherwise) |

Prefer the direct card endpoints for scripted updates; they are deterministic. The chat endpoint is for natural-language requests.

## Errors

| Status | Meaning |
|---|---|
| 401 | Not signed in or session expired: log in again |
| 403 | Your role does not allow this action |
| 404 | Board, column, card, comment, or user not found (or not visible to you) |
| 409 | Username taken, or user already a board member |
| 422 | Invalid input, including unknown body fields, bad enum values, bad dates, out-of-range positions, or an assignee who is not a member |
| 502 / 503 | AI chat only: upstream failure, or no API key configured |

Error bodies are `{"detail": "message"}`. Validation errors from request parsing use FastAPI's format: `{"detail": [{"loc": [...], "msg": "...", ...}]}`. Unknown fields in a request body are rejected rather than ignored.

## Workflow: tracking a project

Uses `curl` and `jq`, with `BASE` and `JAR` set as in Authentication.

```sh
H='Content-Type: application/json'

# 1. Sign in (see Authentication), then create a board for the project
BOARD=$(curl -s -b $JAR -H "$H" -d '{"title": "Payments service", "description": "Q1 rewrite"}' \
  $BASE/api/boards | jq -r .id)

# 2. Read column IDs (Backlog, Discovery, In Progress, Review, Done)
curl -s -b $JAR $BASE/api/boards/$BOARD | jq '.columns[] | {id, title}'
BACKLOG=$(curl -s -b $JAR $BASE/api/boards/$BOARD | jq -r '.columns[0].id')
IN_PROGRESS=$(curl -s -b $JAR $BASE/api/boards/$BOARD | jq -r '.columns[2].id')
DONE=$(curl -s -b $JAR $BASE/api/boards/$BOARD | jq -r '.columns[-1].id')

# 3. Add a card for each work item
CARD=$(curl -s -b $JAR -H "$H" \
  -d '{"title": "Add refund endpoint", "details": "POST /refunds with idempotency key", "priority": "high", "due_date": "2027-01-15", "labels": ["api", "backend"]}' \
  $BASE/api/boards/$BOARD/columns/$BACKLOG/cards | jq -r .id)

# 4. Start work: move to In Progress (to the top), then record progress
curl -s -b $JAR -X PATCH -H "$H" -d "{\"column_id\": \"$IN_PROGRESS\", \"position\": 0}" \
  $BASE/api/boards/$BOARD/cards/$CARD/move > /dev/null
curl -s -b $JAR -X PATCH -H "$H" \
  -d '{"details": "POST /refunds with idempotency key. Handler done; tests pending."}' \
  $BASE/api/boards/$BOARD/cards/$CARD
curl -s -b $JAR -H "$H" -d '{"body": "Blocked on ledger schema change, see PR #42"}' \
  $BASE/api/boards/$BOARD/cards/$CARD/comments

# 5. Finish: move to the last column
curl -s -b $JAR -X PATCH -H "$H" -d "{\"column_id\": \"$DONE\"}" \
  $BASE/api/boards/$BOARD/cards/$CARD/move > /dev/null

# 6. Review state
curl -s -b $JAR $BASE/api/boards | jq '.[] | {title, card_count, done_count}'
curl -s -b $JAR "$BASE/api/boards/$BOARD/activity?limit=10"
```

Guidance for agents:

- Re-read the board (`GET /boards/{b}`) before a batch of changes. Other members may have edited it, and stale IDs return 404.
- Find columns by `title` rather than by index if the board's columns may have been renamed or reordered; treat the last column as done.
- Keep one card per unit of work, with a short title and the details in `details`. Record progress notes as comments so they are timestamped and attributed.
- Use `priority`, `due_date`, and `labels` consistently so `/me/cards` and the board stay useful to humans.
- To assign work, take the user `id` from `members` (share the board first with `POST /boards/{b}/members` if needed).
- Writes are applied immediately, one request at a time; there is no bulk endpoint. Send dependent requests in order.
- People viewing the board in the web app see API changes within a minute; the app refreshes the board, board list, My work, and notifications every 60 seconds.

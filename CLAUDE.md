# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

Directory-specific notes are in `backend/AGENTS.md`, `frontend/AGENTS.md`, and `scripts/AGENTS.md`. Plan progress is in `docs/PLAN.md`. Past snags and their root causes are in `docs/SNAGGING.md`; check it before debugging tooling issues. The DB/API design is in `docs/DATABASE.md`.

## Commands

Backend (run from repo root):
- Install: `uv sync --project backend --dev`
- Tests: `uv run --project backend pytest backend/tests`
- Single test: `uv run --project backend pytest backend/tests/test_boards.py::test_sharing_grants_access_with_roles`
- Coverage: `uv run --project backend pytest backend/tests --cov=app --cov-report=term-missing`
- Live Anthropic test (skipped by default): `RUN_LIVE_AI_TEST=1 uv run --project backend pytest backend/tests/test_ai.py::test_live_anthropic_connectivity`
- Dev server: `uv run --project backend uvicorn app.main:app --app-dir backend --reload`

Frontend (run from `frontend/`):
- `npm run dev` (set `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000` to reach a separately running backend)
- `npm run lint`, `npm run build` (static export to `out/`)
- Unit tests: `npm run test:unit`; single file: `npx vitest run src/components/KanbanBoard.test.tsx`; by name: `npx vitest run -t "<name>"`
- E2E: `npm run test:e2e`. Playwright starts its own backend on :8001 from `backend/.venv` with a temp SQLite DB, plus Next dev on :3000 (both ports must be free). Each test registers its own unique user, so tests are independent.

Docker: `scripts/start.sh` / `scripts/stop.sh` (or `.ps1`) build the `pm-mvp` image and run it on port 8000 with `--env-file .env`, bind-mounting `data/` to `/data`.

## Architecture

- **Single container**: Dockerfile stage 1 runs `next build` (`output: "export"`). Stage 2 copies `frontend/out` into `backend/static`, which FastAPI mounts at `/` after all `/api` routes (`backend/app/main.py`). The committed `backend/static/index.html` is only a placeholder for local runs.
- **Data flow**: The frontend doesn't change the board on its own. `frontend/src/lib/api.ts` calls `/api/...` with `credentials: "include"`, and the UI uses what the API returns. Board saves in `KanbanBoard.tsx` go through a queue (`runMutation`) so quick successive edits are never dropped; drag moves update the UI immediately and roll back if the request fails. The board, boards sidebar, My work, and notification bell re-fetch every minute while the tab is visible (`src/lib/usePeriodicRefresh.ts`); the board skips a refresh during a save, drag, or chat reply, and discards one that a save overtook.
- **Board shape**: `GET /api/boards/{id}` returns `{id, title, description, role, columns: [{id, title, cardIds}], cards: {id: card}, members}`, matching `frontend/src/lib/kanban.ts`. SQLite stores normalized rows with an integer `position`.
- **Auth** (`backend/app/auth.py`): scrypt password hashes and an HttpOnly `pm_session` cookie backed by the `sessions` table. Every route except `/api/health` and login/register depends on `CurrentUser`; never take a user ID from the URL. `AuthGate.tsx` checks `/api/auth/me` on load. Demo account: `user` / `password`.
- **Boards and roles** (`backend/app/board_api.py`): users have many boards; access is via `board_members` with role `owner | editor | viewer`. Call `require_role(connection, board_id, user.id, EDITORS)` (or `("owner",)`) at the start of each write. Non-members get 404, insufficient role 403. Viewers may read and comment. Log user-visible changes with `log_activity`. Full API and role table: `docs/DATABASE.md`.
- **Database** (`backend/app/database.py`):
  - The schema is built by the ordered `MIGRATIONS` tuple on FastAPI startup; `PRAGMA user_version` counts the migrations applied. Migrations run with foreign keys off and must pass `foreign_key_check`.
  - Never drop or recreate an existing DB; append a new `migrate_vN` instead.
  - The path comes from `DATABASE_PATH` and defaults to `data/kanban.sqlite3`.
  - Use the `transaction()` helper for writes.
  - `(column_id, position)` is unique, so card order is always written through `save_order` in `board_api.py`, which parks rows at temporary positions first.
- **Shared board helpers**: `board_api.py` holds `load_board`, `insert_card`, `edit_card`, `relocate_card`, and `remove_card`. Both the REST routes and the AI's `apply_board_update` call them; don't add board writes in `ai.py`. `insert_card`/`edit_card` build SQL from field names, so they filter to `EDITABLE_CARD_FIELDS`.
- **AI chat** (`backend/app/ai.py`, `POST /api/boards/{board_id}/chat`, editors only; `GET` returns the caller's stored history). Each user has a private conversation per board:
  - It sends the board JSON (including members, so it can assign cards) and today's date in the system prompt, plus the last 20 stored messages, to `claude-sonnet-5-5`.
  - The response uses structured output: a JSON schema generated from the Pydantic `AIResponse` model, passed in `output_config.format`.
  - It applies the returned create/edit/move/delete actions in one transaction and rolls them all back if any card or column ID is invalid. The endpoint returns `{response, board}`.
  - A reply is limited to 20 operations, and the system prompt tells the model so. `parse_ai_response` checks `stop_reason` before parsing: `refusal` returns 422 and `max_tokens` returns 502.
  - The Anthropic API rejects `maxItems` and `minimum` in the schema. Enforce limits with Pydantic validators, not `Field` constraints that emit those keywords.
- **Reports** (`backend/app/reports.py`, `GET /api/boards/{id}/reports?days=`, any member; UI in `BoardReports.tsx`): computed on request. Done is the last column and review the one before it; cards get `review_at`/`done_at` and a `card_moves` row from `enter_column` in `board_api.py` whenever they are created or change column.
- `.env` is loaded from the repo root by `ai.py`. Tests mock `app.ai.AsyncAnthropic` with monkeypatch.
- **Backend tests**: fixtures in `backend/tests/conftest.py`: `client` (signed in as the demo user), `anonymous`, `register(username)` (a new signed-in client), and `shared_with(username, role)` (registers and shares `board-1`).
- **Frontend tests**: component tests use `vi.mock("@/lib/api", () => import("@/test/api-mock"))`; mocks reset before each test. Fixtures (`makeBoard`, `makeCard`) are in `src/test/fixtures.ts`.

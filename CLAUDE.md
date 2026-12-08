# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

Directory-specific notes are in `backend/AGENTS.md`, `frontend/AGENTS.md`, and `scripts/AGENTS.md`. Plan progress is in `docs/PLAN.md`. Past snags and their root causes are in `docs/SNAGGING.md`; check it before debugging tooling issues. The DB/API design is in `docs/DATABASE.md`.

## Commands

Backend (run from repo root):
- Install: `uv sync --project backend --dev`
- Tests: `uv run --project backend pytest backend/tests`
- Single test: `uv run --project backend pytest backend/tests/test_ai.py::test_board_update_supports_multiple_operations`
- Live Anthropic test (skipped by default): `RUN_LIVE_AI_TEST=1 uv run --project backend pytest backend/tests/test_ai.py::test_live_anthropic_connectivity`
- Dev server: `uv run --project backend uvicorn app.main:app --app-dir backend --reload`

Frontend (run from `frontend/`):
- `npm run dev` (set `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000` to reach a separately running backend)
- `npm run lint`, `npm run build` (static export to `out/`)
- Unit tests: `npm run test:unit`; single file: `npx vitest run src/components/KanbanBoard.test.tsx`; by name: `npx vitest run -t "<name>"`
- E2E: `npm run test:e2e`. Playwright starts its own backend on :8001 from `backend/.venv` with a temp SQLite DB, plus Next dev on :3000.

Docker: `scripts/start.sh` / `scripts/stop.sh` (or `.ps1`) build the `pm-mvp` image and run it on port 8000 with `--env-file .env`, bind-mounting `data/` to `/data`.

## Architecture

- **Single container**: Dockerfile stage 1 runs `next build` (`output: "export"`). Stage 2 copies `frontend/out` into `backend/static`, which FastAPI mounts at `/` after all `/api` routes (`backend/app/main.py`). The committed `backend/static/index.html` is only a placeholder for local runs.
- **Data flow**: The frontend doesn't change the board on its own. `frontend/src/lib/board-api.ts` calls `/api/users/user-1/board/...` (user ID hardcoded), and the UI uses the board the API returns. Drag moves update the UI immediately and roll back if the request fails.
- **Board shape**: The API returns `{columns: [{id, title, cardIds}], cards: {id: card}}`, matching `frontend/src/lib/kanban.ts`. SQLite stores normalized rows with an integer `position`.
- **Auth**: The `user`/`password` sign-in is client-side only (`AuthGate.tsx`). The API has no authentication; `user_id` comes from the URL path.
- **Database** (`backend/app/database.py`):
  - The schema and seed data are created on FastAPI startup, and the schema version is tracked in `PRAGMA user_version`.
  - Never drop or recreate an existing DB; add ordered migrations instead.
  - The path comes from `DATABASE_PATH` and defaults to `data/kanban.sqlite3`.
  - Use the `transaction()` helper for writes.
  - `(column_id, position)` is unique, so card order is always written through `save_order` in `board_api.py`, which parks rows at temporary positions first.
- **Shared board helpers**: `board_api.py` holds `load_board`, `insert_card`, `edit_card`, `relocate_card`, and `remove_card`. Both the REST routes and the AI's `apply_board_update` call them; don't add board writes in `ai.py`.
- **AI chat** (`backend/app/ai.py`, `POST /api/users/{user_id}/board/chat`; `GET` on the same path returns the stored history):
  - It sends the full board JSON in the system prompt, plus the last 20 stored messages, to `claude-sonnet-5-5`.
  - The response uses structured output: a JSON schema generated from the Pydantic `AIResponse` model, passed in `output_config.format`.
  - It applies the returned create/edit/move/delete actions in one transaction and rolls them all back if any card or column ID is invalid. The endpoint returns `{response, board}`.
  - A reply is limited to 20 operations, and the system prompt tells the model so. `parse_ai_response` checks `stop_reason` before parsing: `refusal` returns 422 and `max_tokens` returns 502.
  - The Anthropic API rejects `maxItems` and `minimum` in the schema. Enforce limits with Pydantic validators, not `Field` constraints that emit those keywords.
- `.env` is loaded from the repo root by `ai.py`. Tests mock `app.ai.AsyncAnthropic` with monkeypatch.

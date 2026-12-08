# Backend

## Stack

- Python 3.14
- FastAPI
- Uvicorn
- SQLite with ordered migrations (`app/database.py`); cookie sessions (`app/auth.py`); boards, sharing, cards, comments, and activity (`app/board_api.py`)
- Anthropic (`claude-sonnet-5-5`) powers the board chat in `app/ai.py`
- `uv` manages dependencies

## Structure

- `app/main.py` creates the FastAPI app, `/api/health`, includes the routers, and mounts the static site last.
- `app/database.py` holds the ordered migrations (`MIGRATIONS`), password hashing, connections, and `transaction()`.
- `app/auth.py` handles sessions (`CurrentUser` dependency), register/login/logout/profile, user search, and `create_board`.
- `app/board_api.py` has boards, members, columns, cards, comments, and activity routes under `/api/boards`, plus the shared board helpers and `require_role`.
- `app/ai.py` implements the per-user board chat: structured-output models, conversation history, and applying AI board updates through the shared helpers. It loads `.env` from the repository root.
- `static/` holds a placeholder page for local runs; the Docker image replaces it with the Next.js static export.
- `tests/` contains pytest tests split by area (`test_auth`, `test_boards`, `test_cards`, `test_database`, `test_ai`), with fixtures in `conftest.py`.
- `pyproject.toml` defines runtime and development dependencies.

## Commands

- `uv sync --project backend --dev`
- `uv run --project backend pytest backend/tests`
- `uv run --project backend pytest backend/tests --cov=app --cov-report=term-missing`
- `uv run --project backend uvicorn app.main:app --app-dir backend --reload`

The default database is `data/kanban.sqlite3` from the repository root. Set `DATABASE_PATH` to override it. The Docker start scripts mount the repository data directory at `/data`.
# Backend

## Stack

- Python 3.14
- FastAPI
- Uvicorn
- SQLite schema initialization, seed data, and board/card API persistence live in `app/database.py` and `app/board_api.py`
- Anthropic (`claude-sonnet-5-5`) powers the board chat in `app/ai.py`
- `uv` manages dependencies

## Structure

- `app/main.py` defines the FastAPI application, the chat routes, and the static site mount.
- `app/database.py` initializes SQLite, seeds the demo user/board, and provides connections.
- `app/board_api.py` implements user-scoped board, column, and card endpoints, plus the shared board helpers (`load_board`, `insert_card`, `edit_card`, `relocate_card`, `remove_card`, `save_order`) that the AI module also uses.
- `app/ai.py` implements the board chat: structured-output models, conversation history, and applying AI board updates. It loads `.env` from the repository root.
- `static/` holds a placeholder page for local runs; the Docker image replaces it with the Next.js static export.
- `tests/` contains pytest tests.
- `pyproject.toml` defines runtime and development dependencies.

## Commands

- `uv sync --project backend --dev`
- `uv run --project backend pytest backend/tests`
- `uv run --project backend uvicorn app.main:app --app-dir backend --reload`

The default database is `data/kanban.sqlite3` from the repository root. Set `DATABASE_PATH` to override it. The Docker start scripts mount the repository data directory at `/data`.
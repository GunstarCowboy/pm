# Backend

## Stack

- Python 3.14
- FastAPI
- Uvicorn
- SQLite schema initialization, seed data, and board/card API persistence live in `app/database.py` and `app/board_api.py`
- `uv` manages dependencies

## Structure

- `app/main.py` defines the FastAPI application and routes.
- `app/database.py` initializes SQLite, seeds the demo user/board, and provides connections.
- `app/board_api.py` implements user-scoped board, column, and card endpoints.
- `app/` contains backend application modules.
- `static/` contains temporary/static files until the Next.js export is integrated.
- `tests/` contains pytest tests.
- `pyproject.toml` defines runtime and development dependencies.

## Commands

- `uv sync --project backend --dev`
- `uv run --project backend pytest backend/tests`
- `uv run --project backend uvicorn app.main:app --app-dir backend --reload`

The default database is `data/kanban.sqlite3` from the repository root. Set `DATABASE_PATH` to override it. The Docker start scripts mount the repository data directory at `/data`.
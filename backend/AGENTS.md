# Backend

## Stack

- Python 3.14
- FastAPI
- Uvicorn
- SQLite will be used for persistence in later parts
- `uv` manages dependencies

## Structure

- `app/main.py` defines the FastAPI application and routes.
- `app/` contains backend application modules.
- `static/` contains temporary/static files until the Next.js export is integrated.
- `tests/` contains pytest tests.
- `pyproject.toml` defines runtime and development dependencies.

## Commands

- `uv sync --project backend --dev`
- `uv run --project backend pytest backend/tests`
- `uv run --project backend uvicorn app.main:app --app-dir backend --reload`
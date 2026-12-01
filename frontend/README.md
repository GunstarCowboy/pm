# Kanban Studio

## Run

Start the backend from the repository root:

```bash
uv run --project backend uvicorn app.main:app --app-dir backend --reload
```

In another terminal:

```bash
cd frontend
npm install
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8000 npm run dev
```

`npm run build` creates the static export in `out/`; Docker packages it with FastAPI.

## Tests

```bash
npm run test:unit
npm run test:e2e
```

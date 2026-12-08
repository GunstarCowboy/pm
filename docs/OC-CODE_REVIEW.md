# OpenCode Code Review

Independent review of the whole repository at `HEAD` (`9857428`, 2026-12-03): backend, frontend, tests, Docker packaging, scripts, and docs. Read-only review; no application files were changed.

Findings are ordered by impact. Each one cites file and line evidence and ends with an action. Items marked **accepted** are documented MVP limitations, not defects.

## Verification performed

| Check | Result |
|---|---|
| Backend tests (`pytest backend/tests`) | 29 passed, 1 skipped (opt-in `RUN_LIVE_AI_TEST=1`) |
| Frontend unit tests (`vitest run`) | 25 passed across 6 files |
| `eslint` and `tsc --noEmit` | Clean |
| Playwright E2E (`playwright test`) | 9 passed |
| Docker image | `pm-mvp:latest` starts and serves `/` (200), the board API (200), and `/docs` (200) |
| Concurrency probe | 50 concurrent card moves returned 200; 30 concurrent card creates returned 201 |
| Input probe | 200 KB column/card titles accepted (200/201); 1 MB chat question accepted |
| Error probe | Unknown user/card returns 404; invalid position returns 422; stale AI reference returns 422 and rolls back |
| `next start` | Fails with `"next start" does not work with "output: export"` |
| Unknown `/api/*` | Returns `404 application/json {"detail":"Not Found"}` (not a defect) |

## Summary

| ID | Priority | Area | Finding |
|---|---|---|---|
| H1 | High | Backend / AI | Output schema sends `minLength`, which Anthropic rejects; every chat can fail as a generic 502 |
| H2 | High | Security / Docker | Unauthenticated API is published on all interfaces |
| H3 | High | Frontend | An open card editor overwrites an AI edit with stale values |
| H4 | High | Frontend | Escape in a column title field saves the rename instead of cancelling |
| M1 | Medium | Frontend | Blur-triggered rename can race the chat and be replaced by its board snapshot |
| M2 | Medium | Backend | No upper bounds on titles, details, questions, or history size |
| M3 | Medium | Backend | AI updates apply against a pre-call board snapshot |
| M4 | Medium | Frontend | `npm start` is broken under static export |
| M5 | Medium | Frontend | Chat history is duplicated in development (Strict Mode) |
| M6 | Medium | Frontend | Drag-and-drop is pointer-only and nests buttons inside `role="button"` |
| M7 | Medium | Frontend | Focus indicators are removed from all form controls |
| M8 | Medium | Frontend | Small text and icon colour contrast is below WCAG AA |
| M9 | Medium | Tests | E2E suite shares one DB, is order-dependent, and hardcodes a Unix venv path |
| M10 | Medium | Tests | No chat E2E test, though the plan requires one |
| M11 | Medium | Docs | Missing README and multiple documents contradict the implementation |
| M12 | Medium | Ops | `.env` hygiene and start-script ordering are unsafe |
| M13 | Medium | Ops | Container runs as root, owns the host bind mount, and has no healthcheck |
| M14 | Medium | Ops | PowerShell start/stop scripts ignore native command failures |
| L1 | Low | Frontend | Chat panel does not auto-scroll to new messages |
| L2 | Low | Frontend | 422 validation errors surface as a generic message; responses are blind-cast |
| L3 | Low | Frontend | Column title local state is not synchronised with props |
| L4 | Low | Frontend | No request timeouts, so a hung call locks the board |
| L5 | Low | Frontend | Busy mutations are silently dropped |
| L6 | Low | Backend | Extra routes and dead code are exposed |
| L7 | Low | Backend | Conversation creation can race and create duplicates |
| L8 | Low | Backend / AI | AI clients are never closed; truncation and provider errors are mislabelled or unlogged |
| L9 | Low | Backend | SQLite stays in rollback-journal mode; a long write lock becomes a 500 |
| L10 | Low | Frontend | Dependencies are behind current releases; no Node version pin |
| L11 | Low | Repo | Hygiene: unused assets, unimported stylesheet, uncommitted deletion, mutable base tags |
| L12 | Low | Tests | Coverage gaps around AI schema, limits, and edge cases |
| L13 | Low | Tests | Root static-page test checks only the placeholder HTML |

## High

### H1. The AI output schema sends a keyword Anthropic rejects

`backend/app/ai.py:122` builds `AI_OUTPUT_SCHEMA = AIResponse.model_json_schema()` and `backend/app/ai.py:302-307` sends it unchanged as `output_config.format.schema`. The models use `Field(min_length=1)` (`ai.py:35,36,58,59,81,82,95,106`), so the generated schema contains `minLength` for several string fields.

Anthropic's structured-output documentation lists string `minLength`/`maxLength` among the constraints that SDK helpers remove and move into the field `description`. The installed SDK behaves exactly that way: `transform_schema(AIResponse)` produces `{"type": "string", "description": "{minLength: 1}"}` with no `minLength` key. Sending the untransformed schema can return 400, which `backend/app/ai.py:309-313` collapses into `302 "Anthropic request failed"`, so a schema error is indistinguishable from an outage.

`docs/SNAGGING.md:23` says a live payload succeeded after removing `maxItems`/`minimum`, but those `min_length` fields predate that claim (introduced in `3a7d9c1`) and no test asserts the wire schema. Treat the claim as unverified for the current code.

Action: send the transformed schema, for example:

```python
from anthropic import transform_schema
AI_OUTPUT_SCHEMA = transform_schema(AIResponse)
```

Alternatively use `client.messages.parse(..., output_format=AIResponse)`, which transforms and validates. Keep the existing Pydantic validation. Add a test that asserts the outgoing schema contains no `minLength`, `maxLength`, `minimum`, or `maxItems` keys.

### H2. The unauthenticated API is published on all interfaces

`scripts/start.sh:13` and `scripts/start.ps1:13` publish `-p 8000:8000`, which binds `0.0.0.0` on the host. The backend has no server-side authentication (`backend/app/main.py:41-48`, `backend/app/board_api.py:12`; acknowledged in `docs/DATABASE.md:53-55`), and `POST /api/users/{user_id}/board/chat` triggers a paid Anthropic call. Anyone on the same network can read or change the board and spend API credits.

Action: bind loopback only in both scripts: `-p 127.0.0.1:8000:8000`. This is the smallest change with the largest security impact.

### H3. An open card editor overwrites an AI edit

`frontend/src/components/KanbanCard.tsx:24-26` keeps `title`/`details` in local state and only re-syncs them when Edit is clicked (`:117-121`). If the chat edits the same card while the editor is open, the prop changes but the fields keep the old values; clicking "Save changes" (`:30-38`) writes the stale values back. The board is disabled while the chat is sending, but the editor stays open with its old state and becomes usable again when the response arrives. `frontend/src/components/KanbanCard.test.tsx` covers "opens with the latest values" only, not prop changes while open.

Action: sync local state when `card.title`/`card.details` change, or close the editor when the board is replaced.

### H4. Escape commits a column rename

`frontend/src/components/KanbanColumn.tsx:78-81` calls `setTitle(column.title)` and then `blur()`. The blur handler runs `commitTitle` (`:39-50`) from the same render, so it still reads the edited `title`, sees it differs from `column.title`, and calls `onRename`. Escape therefore persists the change it was meant to cancel.

Action: set a cancel flag before blurring and return early in `commitTitle`, or commit/cancel explicitly instead of relying on `onBlur`.

## Medium

### M1. Blur-triggered rename can race the chat

`KanbanColumn.tsx:83` disables the title input when `isBusy`, which includes `isChatSending` (`frontend/src/components/KanbanBoard.tsx:240,295`). Clicking Send blurs a focused title field first, so a pending title edit is committed as a PATCH while `BoardChat` starts its POST. `runMutation` (`KanbanBoard.tsx:64-89`) serialises board mutations but knows nothing about chat, and the chat response replaces the whole board (`frontend/src/components/BoardChat.tsx:59`). The rename can disappear from the screen until reload. The move rollback `() => setBoard(board)` (`KanbanBoard.tsx:131`) has the same whole-snapshot weakness.

Action: commit titles on Enter only, or make chat and board writes mutually exclusive and merge the chat result instead of replacing the board.

### M2. No upper bounds on input sizes

`backend/app/board_api.py:38-47,50-60` and `backend/app/ai.py:110-119` reject blank values but impose no length. Verified: a 200 KB column title returns 200, a 200 KB card title returns 201, and a 1 MB `question` is accepted. Card details are re-serialised into the system prompt on every chat (`ai.py:300`), so one pasted blob inflates cost on every subsequent turn and can eventually exceed the context window. `GET /chat` also returns the entire conversation without a limit (`ai.py:272-279`).

Action: add `max_length` (for example title 200, details 5,000, question 2,000) and cap stored history. Optionally send only card ids, titles, and column ids to the model rather than full details.

### M3. AI updates apply against a stale snapshot

`backend/app/ai.py:292-319` loads the board, awaits the multi-second Anthropic call, then opens `BEGIN IMMEDIATE` and applies operations. Any concurrent change makes the model's positions or ids stale. Verified: deleting a card before applying an update returns`422 "Invalid card reference"` and rolls back the whole turn, including the stored question and answer. Not corrupting, but a real race that loses a turn.

Action: capture `boards.updated_at` before the call and re-check it inside the transaction, returning 409 on mismatch; do not hold a write transaction across the network call.

### M4. `npm start` is broken under static export

`frontend/package.json:8` runs `next start`, but `frontend/next.config.ts:3-5` sets `output: "export"`. Verified error: `"next start" does not work with "output: export" configuration. Use "npx serve@latest out" instead.`

Action: remove the script or replace it with `npx serve out`.

### M5. Chat history is duplicated in development

`frontend/src/components/BoardChat.tsx:28-36` appends the GET result to current messages. Next App Router enables Strict Mode by default when `reactStrictMode` is unset (verified `process.env.__NEXT_STRICT_MODE_APP` defaults to `true`), so the effect runs twice and every stored message appears twice.

Action: ignore stale responses with a cleanup flag and initialise once with `setMessages(history)` rather than prepending.

### M6. Drag-and-drop accessibility

`frontend/src/components/KanbanCard.tsx:27-28,54-55` spreads `useSortable` attributes and listeners onto the whole `<article>`. dnd-kit defaults those to `role="button"`, `tabIndex=0`, and `aria-roledescription="draggable"` (`@dnd-kit/core` `core.esm.js:3385-3407`), so the card becomes a button containing Edit and Delete buttons. `KanbanBoard.tsx:40-44` supplies only `PointerSensor`, so Space/Enter cannot move a card. There is no `TouchSensor` and no `touch-action` handling, so mobile drags can be interpreted as scroll.

Action: put drag listeners on a dedicated handle (`setActivatorNodeRef`), add `KeyboardSensor` with `sortableKeyboardCoordinates` and `TouchSensor`, and keep action buttons outside the drag activator.

### M7. Focus indicators are removed

All form controls use `outline-none` with only a border-colour change: `frontend/src/components/AuthGate.tsx:60,78`, `KanbanColumn.tsx:84`, `KanbanCard.tsx:65,74`, `frontend/src/components/NewCardForm.tsx:37,48`, `BoardChat.tsx:130`. Keyboard focus is hard to see and disappears in forced-colours mode.

Action: add `focus-visible:outline-2` rings, matching the buttons that already do this.

### M8. Contrast below WCAG AA

`frontend/src/app/globals.css:5-8` defines `--gray-text #77786e` and `--primary-blue #9685ba`. Measured against the surfaces: `#77786e` on `#f7f5ee` is about 4.1:1, and `#9685ba` on `#fffdf8` is about 3.25:1. Both are used for small text, the column index numbers (`KanbanBoard.tsx:283-286`), and card body text (`KanbanCard.tsx:101-111`). Normal text needs 4.5:1.

Action: darken the tokens (for example `#5f6057` and `#75589a`), or restrict the light purple to large text and icons. The palette is user-approved, so confirm before changing.

### M9. E2E suite shares one database and is order-dependent

`frontend/playwright.config.ts:23` creates one SQLite file per run. `frontend/tests/kanban.spec.ts:183-197` asserts the "Queue" rename from `:56-66` and the card-1 edit/move from `:84-115`, so running it alone, on retry, or in a different order fails. `playwright.config.ts:12` also hardcodes `backend/.venv/bin/python`, which does not exist on Windows even though the repo claims Windows script support.

Action: seed or reset state per test through an API fixture, or make every test create its own data; use `uv run` or a platform-aware path for the backend command.

### M10. No chat E2E coverage

`docs/PLAN.md:146` requires E2E tests for a chat response and automatic board refresh, but `frontend/tests/kanban.spec.ts` has no chat test. Component coverage exists in `KanbanBoard.test.tsx`, not browser coverage.

Action: mock `POST .../chat` with `page.route` and return a `{response, board}` payload; no live Anthropic call is needed.

### M11. Missing README and contradictory documents

- No root `README.md` exists; `AGENTS.md:47` expects a minimal one.
- `docs/PLAN.md:109` still claims 12 backend/15 frontend tests and that Chromium is unavailable. The real counts are 29 backend (1 skipped), 25 frontend, and 9 passing E2E (`docs/SNAGGING.md:25-26` already says so).
- Root `AGENTS.md:10` says chat is a sidebar (it is full-width), `:33` describes a frontend-only demo, and `:37-41` lists a palette the implementation no longer uses (`docs/PLAN.md:14-16` supersedes it). The sections need labelling as starting-point context.
- `docs/DATABASE.md:32` claims the backend validates the five-column rule; no such check exists. The invariant holds only because there is no column-mutation API.
- `docs/SNAGGING.md:26` says "three E2E drag tests"; there are two.

Action: add a short README (requirements, `.env`, start/stop, tests), refresh the verification line, and correct the doc claims above.

### M12. `.env` hygiene and start-script ordering

- `.env` is mode `664`; it contains the live `ANTHROPIC_API_KEY`. It is untracked, gitignored, dockerignored, and absent from git history and the image, which is good; tighten permissions to `600`.
- There is no `.env.example`, and `scripts/start.sh:10` requires `.env`. `start.sh:7` removes the existing container before `docker run` validates the file, so a missing `.env` leaves no container running.
- `.gitignore` ignores `.env` but not `.env.*`; `.dockerignore:3-4` only matches root-level `.env`/`.env.*`, so a nested `frontend/.env.local` would enter the build context.

Action: `chmod 600 .env`, add `.env.example`, add `.env.*` (with `!.env.example`) to `.gitignore`, use `**/.env*` in `.dockerignore`, and preflight `.env` before removing the old container.

### M13. Container runs as root with no healthcheck

`Dockerfile:9-21` has no `USER` (`docker image inspect` reports `User=`), and `scripts/start.sh:12` bind-mounts host `data/`. On a fresh directory the container creates `kanban.sqlite3` as `root`, so the host user cannot write it afterwards. `uv run` can also try to resync at runtime, and there is no `HEALTHCHECK`; `start.sh:8` returns immediately after `docker run -d`, which matches the readiness note in `docs/SNAGGING.md:34`.

Action: run as a non-root user (image `USER` plus host UID/GID, or `--user $(id -u):$(id -g)`), invoke `.venv/bin/uvicorn` directly, and add a healthcheck or a short readiness loop.

### M14. PowerShell scripts ignore native command failures

`scripts/start.ps1:1,6-8` sets `$ErrorActionPreference = "Stop"`, which does not apply to native executables by default, so a failed `docker build` can fall through to `docker rm` and `docker run`. `scripts/stop.ps1:3` lacks the "succeed if absent" handling that `stop.sh:4` has.

Action: set `$PSNativeCommandUseErrorActionPreference = $true` on PowerShell 7.3+, or check `$LASTEXITCODE` after each call; make stop return success when no container exists.

## Low

### L1. Chat panel does not auto-scroll

`BoardChat.tsx:81-111` renders into a fixed-height scroll box but never scrolls to the newest message, so replies can land out of view. Add a bottom sentinel and `scrollIntoView`.

### L2. Validation errors surface as a generic message

FastAPI returns `detail` as a list for schema errors. `frontend/src/lib/board-api.ts:19-26` only handles a string, so a blank title shows "Request failed (422)". `requestJson<T>` (`:30-36`) also blind-casts responses, so a backend shape change fails at render time. Parse list details and add a runtime guard for the chat `board`.

### L3. Column title local state is not synchronised

`KanbanColumn.tsx:37` initialises from props once, so a future AI or refetch rename would leave a stale title. Sync on `column.title`, or reset the draft when the prop changes.

### L4. No request timeouts

`board-api.ts:15-18` passes no signal, and `BoardChat.tsx:51-67` keeps `isSending`/`isChatSending` true until the promise settles. A hung Anthropic or backend call disables the board and sign-out with no recovery. Add `AbortSignal.timeout(...)` and surface a timeout error.

### L5. Busy mutations are silently dropped

`KanbanBoard.tsx:69-71` returns `false` when another save is in flight; delete and drag callers ignore it, so a rapid action can appear to do nothing. Low risk because controls are disabled, but the failure mode is invisible.

### L6. Extra routes and dead code

`backend/app/main.py:36-38` exposes `/api/hello`; FastAPI also exposes `/docs`, `/redoc`, and `/openapi.json` inside the container. `backend/app/ai.py:334` defines `check_anthropic_connectivity`, which has no route and is only used by tests. Remove or intentionally document them.

### L7. Conversation creation can race

`backend/app/ai.py:131-149` reads then inserts, and `conversations` has no `UNIQUE(board_id)` (`backend/app/database.py:49-55`). Two simultaneous first messages can create two conversations, splitting history. Add the constraint or handle the `IntegrityError`.

### L8. AI clients are never closed; errors and truncation are mislabelled

`ai.py:296` and `ai.py:343` construct `AsyncAnthropic` and never call `close()`, leaving socket release to garbage collection. `max_tokens=2048` (`ai.py:299`) can truncate a 20-operation response, and `stop_reason` is never checked, so truncation is reported as "malformed structured output". All `AnthropicError` subclasses become one 502 with no log (`ai.py:309-313,354-358`), hiding bad keys, rate limits, and schema 400s.

Action: close the client in `finally`, raise `max_tokens` or check `stop_reason`, and log the exception while keeping the client-facing detail generic.

### L9. SQLite concurrency posture

`backend/app/database.py:96-102` uses the default rollback journal with `timeout=5`/`busy_timeout=5000`. `BEGIN IMMEDIATE` (`:168-176`) serialises writes correctly, and the concurrency probes above pass, but a writer waiting longer than 5 seconds raises an uncaught `database is locked` 500. `PRAGMA journal_mode=WAL` would improve read/write overlap; not required for the MVP.

### L10. Dependencies and Node pin

Verified latest releases: Next `16.5.0` (installed `16.1.6`), React `19.3.1` (`19.2.3`), Vitest `5.1.2` (`3.2.4`), TypeScript `7.0.2` (`5.9.3`). There is no `engines` field or `.nvmrc`, while Next 16 needs Node >= 20.9. Bump Next/React and align `eslint-config-next`; treat Vitest 5 and TypeScript 7 as separate migrations.

### L11. Repository hygiene

Unused `frontend/public/*.svg`, the intentionally unimported `frontend/src/app/candidate.css` (check its CC BY-NC-SA terms if the repo is shared), and base images on mutable tags (`Dockerfile:1,9`). `docs/CODE_REVIEW.md` is deleted but uncommitted (`git status` shows `D docs/CODE_REVIEW.md`). `Dockerfile:16` copies `backend/tests` and docs into the runtime image.

### L12. Test coverage gaps

The suite is solid on CRUD, moves, persistence, rollback, chat happy paths, history, and concurrent reads. Missing coverage that would catch the findings above:

- No assertion on the outgoing AI schema (would catch H1).
- No test for the 20-operation limit (`ai.py:235`).
- No invalid-reference tests for AI create/edit/delete; only move with a bad column is covered (`tests/test_ai.py:140-169`).
- No test for `position=None` append semantics or clearing card details.
- No concurrent-write test; only 50 concurrent reads (`tests/test_app.py:114-120`).
- No test that `initialize_database` refuses an unknown `PRAGMA user_version` (`database.py:120-124`).
- No test for `stop_reason == "max_tokens"` handling.

### L13. Root static-page test checks only the placeholder

`backend/tests/test_app.py:29-36` asserts `text/html` and `<html` against `backend/static/index.html`, which Docker replaces with the Next export. `docs/PLAN.md:54` claims "FastAPI root and asset checks", but no test verifies the built export or `_next/static` assets. Add a Docker/image smoke check or an asset assertion against the built export.

## Acknowledged MVP limitations (not defects)

These match `docs/PLAN.md`, `docs/DATABASE.md`, and `AGENTS.md`:

- API trusts the URL `user_id`; sign-in is a client-side gate. Consequently any caller can read or write `user-1`'s board. Mitigate network exposure as described in H2.
- One board per user, five fixed columns (rename only), one seeded demo user.
- Local-only deployment and CORS restricted to local dev origins.
- `backend/static/index.html` is a placeholder for local runs; Docker serves the Next export.
- Optimistic updates are required only for moves; create/edit/delete wait for the server.
- AI chat is destructive without confirmation and non-streaming.
- Prompt injection through card text or questions is possible, but it only affects the user's own board and operations are reference-validated.

## What works well

- All SQL is parameterised, and board mutations run in `BEGIN IMMEDIATE` transactions.
- AI board updates roll back atomically if any reference is invalid (verified).
- `save_order`'s park-then-reindex strategy correctly avoids `UNIQUE(column_id, position)`, including multi-card cross-column moves.
- Per-request SQLite connections plus `check_same_thread=False` hold up under concurrent reads and writes (verified).
- Secrets are not committed: `.env` is untracked, gitignored, and dockerignored, and the key never reaches the frontend.
- React escapes all user and AI text; there is no `dangerouslySetInnerHTML`, and API errors are mapped to safe messages.
- The test suite is fast and meaningful, and the code stays small and idiomatic for an MVP.

## Suggested fix order

1. H1 (transform the schema) and H2 (bind to loopback): both one-line changes.
2. H3 and H4 (stale editor, Escape cancel).
3. M1 and M3 (chat/board concurrency), M2 (input caps).
4. M4 and M5 (static export and Strict Mode).
5. M6-M8 (accessibility).
6. M9-M11 (test isolation, chat E2E, docs).
7. M12-M14 (env, container, PowerShell).
8. Low items opportunistically, starting with L2, L4, and L8.

## Notes on claims not reproduced

A review pass suggested unknown `/api/*` paths fall through to `StaticFiles` and return a non-JSON 404. Tested: `GET /api/nope` returns `404 application/json {"detail":"Not Found"}` because the `HTTPException` goes through FastAPI's handler. Not a finding.

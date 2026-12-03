# Code Review

Review of the whole repository at commit `400b2bf` (2026-12-03): backend, frontend, tests, Docker, scripts, and docs.

Two findings were confirmed by running code (H1, H2). The rest come from reading the code. Findings are ordered by priority. Each one ends with an action.

**Status (2026-12-03):** All findings are addressed: H1-H2, M1-M6, and L1-L9 are fixed, except L8, which needed no change. With the fixes, 29 backend tests (plus 1 opt-in live test), 25 frontend unit tests, and all 9 Playwright E2E tests pass. Note that M1 renamed `ai.get_existing_conversation` to `find_conversation` and removed `ai.get_board` and both copies of `reindex_cards`; the shared board helpers now live in `board_api.py`.

## Summary

| ID | Priority | Area | Finding | Status |
|---|---|---|---|---|
| H1 | High | Backend | Concurrent board requests fail with a SQLite thread error | Fixed |
| H2 | High | Frontend | Card edit form shows stale values after an AI edit; saving undoes the AI change | Fixed |
| M1 | Medium | Backend | Board logic is duplicated between `ai.py` and `board_api.py` | Fixed |
| M2 | Medium | Frontend | Chat and board saves can run at the same time, so the chat result can overwrite a move on screen | Fixed |
| M3 | Medium | Full stack | Chat history is stored and sent to the model but never shown after reload | Fixed |
| M4 | Medium | Tests | `chat_with_board` has no direct test | Fixed |
| M5 | Medium | Tests | The E2E suite has never run successfully | Fixed |
| M6 | Medium | Repo | Playwright test artifacts are committed | Fixed |
| L1-L9 | Low | Various | Cleanups and documentation drift | Fixed (L8: no change, as recommended) |

## High

### H1. Concurrent board requests fail with a SQLite thread error

- **Where:** `backend/app/board_api.py:89` (`get_connection`), `backend/app/database.py:98` (`connect_database`)
- **Problem:** `get_connection` is a synchronous generator dependency. FastAPI runs the dependency and the synchronous endpoint as separate thread-pool calls, so they can land on different threads. `sqlite3` connections refuse use from a thread other than the one that created them (`check_same_thread=True` by default).
- **Evidence:** 200 concurrent `GET /api/users/user-1/board` requests through the ASGI app gave `{500: 198, 200: 2}`. The error was `sqlite3.ProgrammingError: SQLite objects created in a thread can only be used in that same thread`. The same 200 requests sent one at a time all returned 200, which is why the existing tests pass. Two browser tabs, or a chat request alongside a board save, can trigger it.
- **Action:** Pass `check_same_thread=False` in `connect_database`. Each request still gets its own connection, so this is safe. Add a backend test that sends a batch of concurrent board reads with `asyncio.gather` and asserts that all return 200.

### H2. Card edit form shows stale values after an AI edit

- **Where:** `frontend/src/components/KanbanCard.tsx:25-26`
- **Problem:** `title` and `details` are `useState(card.title)` / `useState(card.details)`, so they are set only when the card first renders. When the AI (or any reload of the board) changes a card, the card display updates but the form state does not. Opening the edit form shows the old text, and clicking "Save changes" writes it back, silently undoing the AI's edit.
- **Evidence:** A temporary component test rendered a card titled "Old title", re-rendered it with "AI title", and opened the edit form. The title field did not show "AI title", so the assertion failed. The value it did show wasn't captured, but the form has no source for it other than "Old title".
- **Action:** Set `title` and `details` from `card` when the edit button is clicked (`onClick={() => { setTitle(card.title); setDetails(card.details); setIsEditing(true); }}`). Add that test permanently to `KanbanBoard.test.tsx` or a new `KanbanCard.test.tsx`.

## Medium

### M1. Board logic is duplicated between `ai.py` and `board_api.py`

- **Where:**
  - `backend/app/ai.py:116` `get_board` duplicates `board_api.py:173` `read_board`.
  - `ai.py:235` `reindex_cards` is a second version of `board_api.py:151` `reindex_cards`.
  - `ai.py:288-419`: create, move, and delete re-implement the endpoint logic, including the position-shuffling that works around the `(column_id, position)` unique constraint.
  - `ai.py:156` and `ai.py:172` repeat the same conversation query.
- **Problem:** About 200 lines of the trickiest code exist twice, and the copies have already drifted. API-created cards are always appended, AI-created cards can be inserted at a position, and the two use different temporary-position formulas. A fix to one copy, like the unique-position bug in `SNAGGING.md`, has to be found and repeated in the other.
- **Action:** Move the board read and the card create, update, move, and delete steps into plain functions in `board_api.py` that take a `connection` and a `board_id`. Have both the route handlers and `apply_board_update` call them. Keep a single `reindex_cards`. Merge `get_conversation` and `get_existing_conversation`. The existing tests in `test_app.py` and `test_ai.py` should pass without changes.

### M2. Chat and board saves are not coordinated

- **Where:** `frontend/src/components/KanbanBoard.tsx:63` (`runMutation`), `:289` (`<BoardChat onBoardUpdate={setBoard} />`), `frontend/src/components/BoardChat.tsx:42`
- **Problem:** `runMutation` lets only one board save run at a time, but a chat request runs outside it. While the AI is thinking, which can take several seconds, the user can still drag, edit, or delete. When the chat returns, `setBoard(result.board)` replaces the whole board with a copy the server read when it finished the chat. If the user's own change was saved after that read, it disappears from the screen until reload, even though the database has it. This was found by reading the code and has not been reproduced.
- **Action:** Pass the chat's sending state up to `KanbanBoard` and treat it like `isSaving` (disable board interactions while the chat is sending). Also disable the chat's Send button while `isSaving` is true.

### M3. Chat history is persisted but never shown

- **Where:** `backend/app/ai.py:180` (`get_history`), `frontend/src/components/BoardChat.tsx:17`
- **Problem:** Each request sends the last 20 stored messages to the model, but the chat panel always starts empty after a reload or sign-in. The user sees a blank conversation while the model still remembers the old one, so answers can refer to things the user can no longer see.
- **Action:** Add `GET /api/users/{user_id}/board/chat` that returns the stored messages, and load them when `BoardChat` mounts. Alternatively, if history should not survive a reload, stop sending stored history to the model. Pick one so the screen and the model match.

### M4. `chat_with_board` has no direct test

- **Where:** `backend/tests/test_app.py:56` replaces `chat_with_board` entirely with a mock; `backend/tests/test_ai.py` tests only the helpers.
- **Problem:** No test covers:
  - the prompt sent to the model (system prompt including the board JSON, plus the stored history),
  - that the question and answer are saved,
  - that an ordinary question leaves the board unchanged,
  - the 503 error when the API key is missing,
  - turning an `AnthropicError` into a 502 response.

  `PLAN.md` Part 9 lists "prompt payload assembly" as tested.
- **Action:** Add one or two tests that replace `app.ai.AsyncAnthropic` with a fake client using `monkeypatch` (the pattern the connectivity tests already use). Check the arguments it receives, the stored messages, and the returned board.

### M5. The E2E suite has never run successfully

- **Where:** `frontend/package.json` (`@playwright/test` `^1.58.0`), `docs/SNAGGING.md`
- **Problem:** Playwright 1.58 refuses to install its browser on Ubuntu 26.04, so all 9 E2E tests fail before starting. The full browser flows, including drag and drop, have only been checked by hand.
- **Action:** Upgrade `@playwright/test` to a release that supports Ubuntu 26.04, run `npx playwright install chromium`, run `npm run test:e2e`, and fix any failures. Then update `SNAGGING.md`.

### M6. Playwright test artifacts are committed

- **Where:** `frontend/test-results/` (nine `trace.zip` files and `.last-run.json`, added in `400b2bf`)
- **Problem:** These are generated output from a failed local run and change every time the tests run.
- **Action:** Add `/test-results/` and `/playwright-report/` to `frontend/.gitignore`, then run `git rm -r --cached frontend/test-results`.

## Low

### L1. `.env` is loaded twice

`backend/app/main.py:10` and `backend/app/ai.py:17` both call `load_dotenv`. In `main.py`, this forces the `app.ai` and `app.board_api` imports to come after executable code.

**Action:** Keep only the call in `ai.py`, which needs the key, and move the `main.py` imports back to the top.

### L2. Connectivity endpoint is a billable public route

`GET /api/ai/connectivity` (`backend/app/main.py:49`) makes a paid Anthropic call on every request, and the UI no longer uses it. The live test calls `check_anthropic_connectivity()` directly, not the route.

**Action:** Remove the route and its test (`test_ai_connectivity_endpoint_reports_missing_key`), and keep the function for the live test.

### L3. Raw API errors are shown to users

`frontend/src/lib/board-api.ts:21` builds messages like `Board API request failed (422): {"detail":[...]}`, and the board and chat display them as-is.

**Action:** Show FastAPI's `detail` text when it is a string; otherwise show a short generic message.

### L4. Unused frontend code

`createId` in `frontend/src/lib/kanban.ts:164` is no longer used. `initialData` is used only by tests.

**Action:** Delete `createId`, and move `initialData` into a test fixture such as `src/test/fixtures.ts`.

### L5. Inconsistent empty-details handling

Creating a card with empty details stores the literal text `"No details yet."` (`board_api.py:252`, `ai.py:318`). Editing a card to empty details stores `""`.

**Action:** Always store `""`, and have `KanbanCard` show a gray "No details yet." placeholder when details are empty.

### L6. Python version mismatch

`backend/pyproject.toml` says `requires-python = ">=3.12"`, while `backend/AGENTS.md` and the Docker image use Python 3.14.

**Action:** Set `requires-python = ">=3.14"` and run `uv lock`.

### L7. Stray root virtual environment

Every `uv run` prints a warning that ``VIRTUAL_ENV=.venv`` doesn't match `backend/.venv`. It comes from the repository-root `.venv` that `SNAGGING.md` mentions (where `uv` was installed).

**Action:** Install `uv` outside the repository (for example with the standalone installer), then deactivate and delete the root `.venv`.

### L8. Blocking SQLite calls in an async endpoint

`chat_with_board` (`ai.py:427`) is `async` but runs synchronous SQLite queries on the event loop, so other requests wait while they run. This is harmless for one local user.

**Action:** None needed for the MVP. If M1 is done, consider a sync `def` endpoint using the sync `Anthropic` client so FastAPI runs it in its thread pool. That requires H1 to be fixed first.

### L9. Documentation drift

- `backend/AGENTS.md`: says `static/` holds files "until the Next.js export is integrated", and doesn't mention `ai.py` or the chat endpoint.
- `frontend/AGENTS.md`: doesn't mention `BoardChat`. Its "Later API integration should replace in-memory mutations" note is out of date.
- `docs/PLAN.md` Part 10 calls the chat a "sidebar", but it now sits full-width below the header (see `SNAGGING.md`).
- `docs/DATABASE.md` "Board API" doesn't list the chat endpoint.

**Action:** Update these files after the code changes above land.

## Accepted MVP Constraints (no action)

- Sign-in is checked only in the browser, and the API trusts the `user_id` in the URL. This is documented in `DATABASE.md#authentication-boundary`.
- The frontend hardcodes `user-1` (`board-api.ts:4`).
- CORS allows only the local dev origins (`main.py:31`).
- `frontend/src/app/candidate.css` is unused but kept intentionally as design reference (`PLAN.md`).

## Suggested Order

1. H1 and H2: small fixes with clear tests.
2. M6, then M5: get a clean repository and a working E2E run, to verify the larger changes that follow.
3. M1, then M4: remove the duplication with the existing tests in place, then cover the chat flow.
4. M2 and M3.
5. Low items, finishing with L9 (docs).

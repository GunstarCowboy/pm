# Code Review (with diagrams)

Whole-repository review at `7fd3067` (2026-12-08): backend, frontend, Docker, and scripts. No application files were changed during the review.

**Status update (2026-12-08):** All five Low issues (9-13) are resolved in the working tree (not yet committed). High and Medium issues (1-8) are still open.

## Verification

| Check | Result |
|---|---|
| Backend tests | 29 passed, 1 skipped (live AI test, opt-in) |
| Frontend unit tests | 25 passed (6 files) |
| `eslint`, `tsc --noEmit` | Clean |
| AI output schema (`AIResponse.model_json_schema()`) | Contains `minLength` |
| Throwaway test: type in a column title, press Escape | `onRename` called once (rename saved) |
| After the Low fixes: backend tests | 30 passed, 1 skipped (2 tests added for `stop_reason`, `/api/hello` test removed) |
| After the Low fixes: frontend unit tests, `eslint`, `tsc --noEmit` | 25 passed, clean, clean |
| After the Low fixes: `start.sh` run without `.env` | Exits 1 with a message before calling Docker |

`docs/OC-CODE_REVIEW.md` (2026-12-03) is committed, but its findings have not been fixed: no application code has changed since `9857428`. The findings below that are still open are restated here and checked again.

## Summary

13 issues found: 4 High, 4 Medium, 5 Low. 5 are resolved (all Low) and 8 are open.

```mermaid
---
config:
  themeVariables:
    pie1: "#753991"
    pie2: "#ecad0a"
    pie3: "#209dd7"
---
pie showData
    title Issues by priority
    "High" : 4
    "Medium" : 4
    "Low" : 5
```

```mermaid
---
config:
  themeVariables:
    xyChart:
      plotColorPalette: "#209dd7"
---
xychart-beta
    title "Issues by area"
    x-axis ["Backend / AI", "Frontend", "Security / Ops"]
    y-axis "Number of issues" 0 --> 7
    bar [6, 5, 2]
```

```mermaid
---
config:
  themeVariables:
    pie1: "#032147"
    pie2: "#888888"
---
pie showData
    title Issues by status
    "Open" : 8
    "Resolved" : 5
```

| Area | High | Medium | Low | Total |
|---|---|---|---|---|
| Backend / AI | 2 | 1 | 3 | 6 |
| Frontend | 1 | 3 | 1 | 5 |
| Security / Ops | 1 | 0 | 1 | 2 |
| **Total** | **4** | **4** | **5** | **13** |

| ID | Priority | Status | Area | Finding |
|---|---|---|---|---|
| 1 | High | Open | Backend / AI | Structured-output schema contains `minLength`, which the API does not support |
| 2 | High | Open | Backend / AI | `max_tokens=2048` with default adaptive thinking can truncate the JSON reply |
| 3 | High | Open | Frontend | Escape in a column title saves the rename instead of cancelling (reproduced) |
| 4 | High | Open | Security / Ops | Unauthenticated API is published on all host interfaces |
| 5 | Medium | Open | Frontend | An open card editor overwrites newer AI edits with stale values |
| 6 | Medium | Open | Frontend | Chat history is loaded twice in development (Strict Mode) |
| 7 | Medium | Open | Frontend | Selecting text in the card editor can start a card drag |
| 8 | Medium | Open | Backend | No upper bounds on titles, details, or chat questions |
| 9 | Low | Resolved | Backend / AI | Refusal and truncation are both reported as "malformed structured output" |
| 10 | Low | Resolved | Backend / AI | The model is not told about the 20-operation limit |
| 11 | Low | Resolved | Backend | Leftover code: `/api/hello`, `check_anthropic_connectivity` duplicates `extract_text` |
| 12 | Low | Resolved | Frontend | `useMemo` for `cardsById` adds nothing |
| 13 | Low | Resolved | Ops | `start.sh` removes the running container before it checks that `.env` exists |

## High

### 1. Structured-output schema contains `minLength`

`backend/app/ai.py:122` sends `AIResponse.model_json_schema()` unchanged as `output_config.format.schema` (`ai.py:302-307`). The `Field(min_length=1)` constraints (`ai.py:35,36,58,59,81,82,95,106,111`) put `minLength` into that schema. Anthropic's structured-output docs list `minLength`/`maxLength` as unsupported, along with `minimum` and `maxItems`, which the project already had to remove (`docs/SNAGGING.md`). The API rejects the request with a 400, which `ai.py:309-313` turns into a generic `502 Anthropic request failed`. No test checks the outgoing schema; `test_ai.py:353` only checks `type`. The live test calls `check_anthropic_connectivity`, which sends no schema.

**Fix:** Drop `min_length` from the models. The existing `field_validator`s already reject blank strings, and Pydantic validation still runs in `parse_ai_response`. Add a test asserting that the schema JSON contains none of `minLength`, `maxLength`, `minimum`, or `maxItems`.

### 2. `max_tokens=2048` can truncate the reply

`ai.py:299` sets `max_tokens=2048`. On `claude-sonnet-5-5`, leaving out `thinking` runs adaptive thinking, and thinking tokens count toward `max_tokens`. A multi-card update plus reasoning can hit the limit. The JSON is then cut off, and the user gets `502 malformed structured output` (`ai.py:203-207`). The code never checks `stop_reason`.

**Fix:** Raise `max_tokens` (around 16000 is a safe non-streaming value) or set `output_config.effort` to `low` for this chat route. Report `stop_reason == "max_tokens"` with its own error message (see 9).

### 3. Escape saves the column rename (reproduced)

`frontend/src/components/KanbanColumn.tsx:245-248`: the Escape handler calls `setTitle(column.title)` and then `blur()`. The blur fires `commitTitle` right away, and it still reads the edited `title` from the current render, because the state update has not applied yet. A temporary Vitest test (type "Changed", press Escape) confirmed that `onRename` is called once.

**Fix:** Use a ref to skip the commit on Escape, for example `cancelRef.current = true` before `blur()`, then check and reset it in `commitTitle`. Alternatively, have `commitTitle` take the value to commit as an argument. Add the test as a regression test.

### 4. Unauthenticated API published on all interfaces

The API has no authentication, and `user_id` comes from the URL (a documented MVP limit). But `scripts/start.sh:10` and `start.ps1` use `-p 8000:8000`, which binds to `0.0.0.0` on the host. Anyone on the same network can read and change the board and spend Anthropic credit through `/board/chat`.

**Fix:** Publish on loopback only: `-p 127.0.0.1:8000:8000` in both start scripts.

## Medium

### 5. Card editor overwrites newer edits

`KanbanCard.tsx:25-26,117-121` copies `card.title`/`details` into local state when editing starts. If the AI changes that card while the editor is open, the inputs are only disabled while busy. They are not refreshed, so Save sends the old values back and silently reverts the AI edit.

**Fix:** When `card` changes while editing, reset the local state or close the editor. Keying the edit form on `card.title + card.details` works.

### 6. Chat history duplicated in development

`BoardChat.tsx:29-37` adds the fetched history to the existing messages with `[...history, ...current]` and has no cleanup. React Strict Mode runs the effect twice in development, so every stored message appears twice. Production is not affected.

**Fix:** Use an `ignore` flag in the effect cleanup, or replace the messages (`setMessages(history)`) and stop the user from sending until history has loaded.

### 7. Text selection in the card editor can start a drag

`KanbanCard.tsx:54-55` spreads the `useSortable` listeners onto the whole `<article>`, including while the edit form is open. `useSortable` is disabled only while the board is busy (`:28`). A pointer drag of more than 6px inside the title input or details textarea, for example to select text, bubbles up and starts dragging the card. Not reproduced in a browser.

**Fix:** `useSortable({ id, disabled: isBusy || isEditing })`.

### 8. No size limits on user input

`board_api.py` `ColumnRenameRequest`, `CardCreateRequest`, and `CardUpdateRequest`, and `ai.py` `ChatRequest`, have no length limits. The earlier review's probe accepted 200 KB titles and a 1 MB chat question. The full board goes into the system prompt on every chat, so one large card makes every later AI call bigger and slower.

**Fix:** Cap lengths in the existing `field_validator`s, not with `Field(max_length=...)` on models that feed the AI schema (see 1). Use limits that suit a kanban card, for example 200 characters for titles and 5000 for details and questions.

## Low

### 9. Refusal and truncation are reported as malformed output

`parse_ai_response` (`ai.py:197-207`) does not check `message.stop_reason`. `refusal` (Sonnet 5.5 safety classifiers) and `max_tokens` both end up as "malformed structured output", which hides the real cause. Check `stop_reason` first and return a specific message for each case.

**Resolved:** `parse_ai_response` checks `stop_reason` before parsing. `refusal` returns 422 "The AI declined this request." and `max_tokens` returns 502 "Anthropic response was cut off (max_tokens)". `test_parse_ai_response_reports_stop_reason` covers both cases, and the fake Anthropic replies in `test_ai.py` now include `stop_reason`.

### 10. The model is not told about the operation limit

`apply_board_update` rejects more than 20 operations (`ai.py:235-239`), but neither `SYSTEM_PROMPT` nor the schema mentions the limit. A request such as "add 25 cards" costs a full model call and then fails with a 422. Add one sentence about the limit to `SYSTEM_PROMPT`.

**Resolved:** `SYSTEM_PROMPT` now states the 20-operation limit and tells the model to do the first 20 operations and say what is left. The server-side check is unchanged.

### 11. Leftover code

`main.py:36-38` `/api/hello` is a scaffold route. `check_anthropic_connectivity` (`ai.py:334-370`) is used only by the live test and repeats `extract_text`. Remove the route, and reuse `extract_text` (or drop the function and point the live test at `chat_with_board`, which would also cover finding 1).

**Resolved:** Removed the `/api/hello` route and `test_hello_api`. `check_anthropic_connectivity` is kept for the live test and now calls `extract_text`.

### 12. `useMemo` for `cardsById` adds nothing

`KanbanBoard.tsx:211` wraps `board?.cards ?? {}` in `useMemo` keyed on `board?.cards`, which returns the same object anyway. Use `board.cards` directly after the `!board` guard.

**Resolved:** Removed the `useMemo` and its import. The drag overlay reads `board.cards[activeCardId]` directly.

### 13. `start.sh` replaces the container before validating `.env`

`scripts/start.sh` (and `.ps1`) run `docker rm -f` before `docker run --env-file .env`. If `.env` is missing, the old container is already gone when the run fails. Check for `.env` at the top of the script.

**Resolved:** `start.sh` exits with a message and `start.ps1` throws when `.env` is missing, before any Docker command. `start.sh` was checked by running it without `.env`; `start.ps1` was not run (no PowerShell on the review host).

## Still open from the earlier review, not restated above

From `docs/OC-CODE_REVIEW.md`, still accurate: container runs as root and has no healthcheck (M13), `npm start` fails with static export (M4), the chat panel does not auto-scroll (L1), and there is no chat E2E test (M10). Those items are not repeated here.

## What is in good shape

- Card ordering goes through `save_order` with temporary parking positions, so the `UNIQUE (column_id, position)` constraint can't be violated mid-update. Both the REST routes and the AI share the board helpers.
- AI updates run in one transaction and roll back fully when any reference is invalid. Card and column IDs are checked against the user's own board.
- Requests use `extra="forbid"`, and ownership is checked with joins on `boards.user_id`.
- Drag moves update the UI immediately and roll back on failure, and other changes are blocked while a request is in flight.

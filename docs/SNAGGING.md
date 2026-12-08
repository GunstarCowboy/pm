# Snagging List

Historical log of implementation and testing snags encountered through Part 10 and the 2026-12-03 code review of [the project plan](./PLAN.md), updated 2026-12-03. Status distinguishes fixed application defects from tooling limitations and accepted MVP constraints.

## Requirement Clarified

The AI provider requirement was initially ambiguous across project guidance. The user clarified that implementation should follow the repository documentation and use Anthropic with model identifier `claude-sonnet-5-5`; that integration was completed in Parts 8–10.

## Resolved

| Issue | Root cause | Fix and outcome |
|---|---|---|
| Installing `uv` into the host Python environment failed. | The host uses an externally managed Python environment (PEP 668), which rejects `pip install --user`. | Installed `uv` in the repository virtual environment instead. |
| Backend tests initially could not import `app`. | Pytest was launched from the repository root, where the backend package was not on the import path. | Configured pytest's backend `pythonpath` and ran backend tests from `backend/`. |
| Backend tests emitted a Starlette `TestClient` deprecation warning. | Starlette's test client depended on the deprecated `httpx` integration. | Replaced it with `httpx2`'s `ASGITransport` and `AsyncClient`; backend tests passed without that warning. |
| The initial frontend did not support editing cards, despite the plan requiring it. | The existing demo implemented add, delete, rename, and drag operations, but not card editing. | Added card editing and tests while integrating the static frontend. |
| Board changes disappeared after refresh, sign-out, or container replacement. | The frontend continued to initialize and mutate an in-memory demo board instead of loading from or saving to the board API. SQLite and the Docker data mount were not the cause. | Connected board loading and mutations to FastAPI, added loading/error handling, and verified saved data across reload, sign-in, and container replacement. |
| Dragging a card briefly showed it in its original location before it appeared at the destination. | The UI waited for the move request to finish before displaying the newly calculated board order. | Apply the local order immediately, replace it with the API's canonical response on success, and restore the previous board with an error on failure. Manual checks confirmed both immediate movement and failure rollback. |
| The drag-failure browser check's error assertion was ambiguous. | Next.js adds an empty route-announcer element with `role="alert"`, so a role-only locator matched both it and the app's error. | Changed the regression assertion to locate the exact `Failed to fetch` text. The test also waits for its intercepted abort to finish before removing the route, avoiding a route-cleanup race. |
| Applying the candidate stylesheet literally risked breaking the board layout. | Its fixed-width/float-based layout and external image assets did not fit the responsive app layout and local deployment. | Adapted the visual styling to the existing responsive structure without changing board behavior or adding external asset dependencies. |
| Direct AI module tests could not find `ANTHROPIC_API_KEY`. | Environment loading previously existed only in `app/main.py`, so importing or invoking `app.ai` directly bypassed `.env` loading. | Added root `.env` loading to `app/ai.py`; direct tests and the FastAPI app now use the same configuration. |
| Multiple-card AI create and move operations raised SQLite unique-position errors. | Final card positions were written before temporary positions displaced existing rows, so two cards could briefly share the same `(column_id, position)` pair. | Added temporary-position shifts before card insertion and cross-column moves, then restored canonical positions inside the existing transaction. Focused and rollback tests verify the fixed ordering. |
| Live Anthropic chat returned 400 errors for the generated Structured Output schema. | Pydantic emitted `maxItems` and `minimum`, keywords that this Anthropic API rejected for array and integer fields. | Removed unsupported JSON Schema constraints and preserved limits and non-negative position checks in Pydantic and application validation. The exact live payload then returned valid structured JSON. |
| The chat panel made the board columns too narrow and initially occupied too much vertical space. | Placing chat beside the board reserved a fixed sidebar width; moving it into the header made the header unnecessarily tall for the desired chat layout. | Put chat full-width directly below the complete header, with a compact 300px panel and two-line input; kept sign-out beside the title. Focused tests and the production build passed. |
| Automated Playwright browser tests could not be run on this host. | Playwright 1.58 needed browser revision 1208, but the cache only had revision 1255, and 1.58's installer rejects Ubuntu 26.04 ("Playwright does not support chromium on ubuntu26.04-x64"). Chromium itself ran fine. | Upgraded `@playwright/test` to 1.65.2, which uses the cached revision 1255. The full E2E suite now runs. |
| The three E2E drag tests failed once the suite could run. | The test drag helper used raw mouse coordinates without scrolling. Since the chat panel moved below the header, the cards start below the 720px viewport (card at y=731), so the mouse was pressed outside the page and no drag or move request happened. | The helper now scrolls the card into view before dragging. All 9 E2E tests pass. |
| Concurrent board requests returned 500 errors. | The synchronous `get_connection` dependency and the endpoint can run on different thread-pool threads, and `sqlite3` rejects connections used from another thread. 198 of 200 concurrent reads failed; sequential reads all passed. | `connect_database` passes `check_same_thread=False` (each request still has its own connection). A concurrent-read regression test was added. |

## Part 11 (2026-12-08)

| Issue | Root cause | Fix and outcome |
|---|---|---|
| Board and column titles rendered at body size and color after the redesign. | `globals.css` set `input { font: inherit; color: inherit }` outside any cascade layer. Unlayered CSS beats Tailwind 4's `@layer utilities`, so `text-2xl` and `text-navy` on inputs were ignored. | Moved base rules into `@layer base` and the shared `.field`/`.btn-*` classes into `@layer components`. Screenshots confirmed the fix. |
| Every Vitest test that touched `localStorage` failed with "Cannot read properties of undefined (reading 'clear')". | Node 26 defines a global `localStorage` that is `undefined` unless Node is started with `--localstorage-file` (it prints a warning saying so). Because the key already exists, Vitest does not install jsdom's `localStorage`. `node --no-webstorage` confirmed it. | `src/test/setup.ts` defines `globalThis.localStorage` as jsdom's, so tests work on any Node version without flags. |
| Component test runs hung with no output and many worker processes. | `vi.mock("@/lib/api", () => import("@/test/api-mock"))`, and `api-mock` re-exported `ApiError` from `../lib/api`, which is the module being mocked. The factory waited on itself. | Moved `ApiError`/`errorMessage` to `src/lib/errors.ts`, which the mock imports directly. |
| A card edit made in quick succession after another (details, then priority) was lost (found by Playwright). | `runMutation` was single-flight and returned `false` for a save requested while another was in flight, silently dropping it. | Saves now run through a promise queue in request order. Card dialog fields stay enabled while a save is pending; label controls remain disabled because they derive the new list from current state. A unit test covers the queue. |
| Typing in the card dialog lost focus whenever the board re-rendered (for example after adding a label). React also warned "A component suspended inside an `act` scope" in one test. | `Modal`'s effect depended on `onClose`, which `KanbanBoard` recreates on every render. Each re-render re-ran the effect, refocusing the previous element and then the dialog panel. Instrumenting React's act queue showed the warning came from a synchronous `blur` of the "Add label" input during a commit, which re-entered the act flush. | The effect now runs once per dialog and reads `onClose` through `useEffectEvent`. A regression assertion that focus stays on the label input fails on the old code and passes now. |
| An independent review (2026-12-08) found that `PATCH` with `{"labels": null}` or `{"details": null}` returned 500. The same happened when the AI cleared labels, and the user's chat message was lost. | `to_column_value` stored `json.dumps(None)` (the string `"null"`, which fails response validation) and called `None.strip()`. Reproduced before fixing. | `null` now clears labels to `[]` and details to `""`, as the API docs say. Tests cover both REST and AI. |
| The same review found that changing the password left every other session signed in for up to 30 days. | `update_me` updated the hash but never touched `sessions`. | A password change deletes the user's other sessions and keeps the current one. Covered by a test. |
| The same review found that the AI chat checked the editor role only before the model call, which can take seconds. | Access could be removed mid-request, yet the changes were still applied. | `require_role` runs again inside the write transaction. A test demotes the user during the fake model call and expects 403 with the board unchanged. |
| Playwright never started its backend. | `playwright.config.ts` waited on `/api/hello`, which was removed in the 2026-12-08 cleanup. | Added `GET /api/health` and pointed the config at it. |
| Ending dev servers with `pkill -f "port 8001"` killed the calling shell. | The pattern also matched the shell's own command line. | Stop servers by port (`fuser -k 8001/tcp`) or run them as tracked background tasks. |

## Accepted Risks

| Risk | Mitigation |
|---|---|
| Prompt injection: board content (card text, labels, member display names) is sent to the model, so a viewer could write text meant to steer an editor's AI into edits. | The system prompt says board JSON is data, never instructions. AI edits are limited to the board, applied under the editor's name, shown immediately, and recorded in the activity feed. A complete defence is not possible while user text goes to the model. |

## Tooling and Verification Limitations

| Issue | Root cause / evidence | Mitigation or current status |
|---|---|---|
| Frontend commands emit a Node `module.register()` deprecation warning. | The warning comes from the Node 26/Next.js tooling path, not application code; builds and tests still pass. | No application workaround was warranted. Revisit when the upstream tooling replaces the deprecated API. |
| One request immediately after replacing a test container returned an empty response. | Container logs showed normal startup and Uvicorn became responsive shortly afterward; subsequent API and persistence checks passed. The one-off observation did not establish a persistent application defect. | Wait for the service to become responsive before making test requests. A readiness check is preferable to assuming the container is ready immediately. |

## Lessons for Future Development

- Keep the board as the primary, full-width surface; don't reserve a sidebar for supporting chat unless that tradeoff is intended.
- For compact chat panels, bound the panel height and make the conversation area scroll instead of letting chat content expand the page.

## Useful Details to Provide Up Front

For layout requests, specify where the element belongs relative to the header and main content, whether it should be full-width or sidebar-width, its approximate height/line count, and how it should adapt on smaller screens. Also mention where adjacent controls such as sign-out should live.

## Resolved MVP Constraint

Through Part 10, sign-in was a client-side demo gate and the API trusted the user ID in the URL. Part 11 replaced this with server-side sessions; see [the authentication notes](./DATABASE.md#authentication).


# Snagging List

Historical log of implementation and testing snags encountered through Part 10 of [the project plan](./PLAN.md), updated 2026-12-03. Status distinguishes fixed application defects from tooling limitations and accepted MVP constraints.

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

## Tooling and Verification Limitations

| Issue | Root cause / evidence | Mitigation or current status |
|---|---|---|
| Automated Playwright browser tests could not be run on this host. | Playwright 1.58 needs browser revision 1208 (`chromium_headless_shell-1208`), but `~/.cache/ms-playwright` only has revision 1255, presumably from a newer Playwright install. `npx playwright install chromium` fails with "Playwright does not support chromium on ubuntu26.04-x64". Chromium itself works on this host: the cached revision 1255 headless shell runs and has no missing libraries. | Used the integrated browser for manual interaction checks. To run the E2E tests, either install revision 1208 with `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 npx playwright install chromium` (the download was very slow and was cancelled on 2026-12-03), or upgrade `@playwright/test` to a release that supports Ubuntu 26.04. The full automated browser run is still unverified. |
| Frontend commands emit a Node `module.register()` deprecation warning. | The warning comes from the Node 26/Next.js tooling path, not application code; builds and tests still pass. | No application workaround was warranted. Revisit when the upstream tooling replaces the deprecated API. |
| One request immediately after replacing a test container returned an empty response. | Container logs showed normal startup and Uvicorn became responsive shortly afterward; subsequent API and persistence checks passed. The one-off observation did not establish a persistent application defect. | Wait for the service to become responsive before making test requests. A readiness check is preferable to assuming the container is ready immediately. |

## Lessons for Future Development

- Keep the board as the primary, full-width surface; don't reserve a sidebar for supporting chat unless that tradeoff is intended.
- For compact chat panels, bound the panel height and make the conversation area scroll instead of letting chat content expand the page.

## Useful Details to Provide Up Front

For layout requests, specify where the element belongs relative to the header and main content, whether it should be full-width or sidebar-width, its approximate height/line count, and how it should adapt on smaller screens. Also mention where adjacent controls such as sign-out should live.

## Known MVP Constraint

Sign-in is a client-side demo gate, not server-side authentication. The backend must not treat a browser-supplied user ID as proof of identity. This is an explicit MVP limitation; secure multi-user use requires server-validated authentication and deriving the user identity from the authenticated request. See [the database and authentication notes](./DATABASE.md#authentication-boundary).


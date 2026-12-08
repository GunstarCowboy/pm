# Project Management MVP Plan

## Scope

- Next.js frontend, Python FastAPI backend, SQLite database, and Docker packaging.
- Parts 1-10 delivered the original MVP: one hardcoded user (`user` / `password`), one board, five renamable columns, card CRUD and drag-and-drop, and an AI chat.
- Part 11 extends it into a multi-user project management app: real accounts, any number of boards per user, sharing with roles, richer cards, comments, and an activity feed. The demo `user` / `password` account and its board are kept.
- Anthropic Claude Sonnet 5.5 powers a backend chat endpoint. Use the Anthropic catalog identifier supplied by the user: `claude-sonnet-5-5`.
- API keys come from `.env` at the project root.

## Current UI Design Decisions

- Part 11 replaced the earlier Georgia/warm-paper look (inspired by [candidate.css](../frontend/src/app/candidate.css), which remains unused) with a modern design built on the AGENTS.md palette: navy sidebar, yellow accents, blue links/focus, purple primary buttons, system sans-serif type. Tokens and shared `.field`/`.btn-*` classes live in [globals.css](../frontend/src/app/globals.css) inside `@layer base`/`@layer components` so Tailwind utilities can override them (see [SNAGGING.md](./SNAGGING.md)).
- Layout: a sidebar lists "My boards" and "Shared with me"; the board fills the rest. The AI assistant and the activity feed open as right-hand drawers, and card details, sharing, new-board, and account settings use modal dialogs. This keeps the board full-width (an earlier lesson).
- Cards on the board are compact summaries (labels, title, two-line details, priority, due date, comment count, assignee). All editing happens in the card dialog, which saves each field as it changes.

## Part 1: Planning

- [x] Review repository guidance and existing frontend.
- [x] Document the existing frontend in `frontend/AGENTS.md`.
- [x] Expand this plan with implementation steps, tests, and success criteria.
- [x] Obtain user approval before implementation.

**Tests:** Documentation review only.

**Success criteria:** This plan is unambiguous, and the frontend-specific guidance matches the current code.

## Part 2: Docker and Backend Scaffolding

- [x] Create the backend FastAPI application structure and Python dependencies managed by `uv`.
- [x] Add Docker build and run configuration.
- [x] Add Linux, macOS, and Windows start/stop scripts.
- [x] Add a FastAPI health or hello-world endpoint. (`/api/hello` was removed on 2026-12-08 as leftover scaffolding; see `CODE-REVIEW.md` issue 11.)
- [x] Configure FastAPI to serve a temporary static success page at `/`.
- [x] Add environment loading for `ANTHROPIC_API_KEY` and local configuration.
- [x] Add backend test configuration and initial tests.

**Tests:** Backend unit test for app startup and API response; Docker build/start check; static root response check; start/stop script smoke checks where available.

**Success criteria:** The container builds and starts locally; `/` serves static content; the API returns successfully; stop scripts stop the container.

## Part 3: Static Frontend Integration

- [x] Configure Next.js for static export.
- [x] Build the existing Kanban demo as static assets.
- [x] Serve static assets through FastAPI so `/` is the application root.
- [x] Preserve the five demo columns, card data, rename, add, delete, edit, and drag behavior.
- [x] Update Docker configuration to include the frontend build.
- [x] Apply the candidate-inspired visual redesign without changing board functionality or responsive behavior.
- [x] Replace card action text with accessible pencil and trash icons.

**Tests:** Vitest component and board-state tests; Playwright browser checks; static build verification; FastAPI root and asset checks.

**Success criteria:** `/` serves the demo board from the Docker container; board interactions work in the browser; backend and frontend tests pass.

## Part 4: Sign-In Experience

- [x] Add a sign-in page or modal for `/`.
- [x] Accept only `user` / `password` for the MVP.
- [x] Prevent board rendering until sign-in succeeds.
- [x] Add an explicit sign-out action.
- [x] Keep the implementation simple and suitable for replacing with real authentication later.

**Security boundary:** In Parts 4-10, sign-in was a client-side demo gate only. Part 11 replaced it with server-side sessions; see [DATABASE.md](./DATABASE.md#authentication).

**Tests:** Valid login succeeds; invalid credentials fail; unauthenticated board access is blocked; logout returns to sign-in; unit and Playwright coverage.

**Success criteria:** The dummy credentials work consistently in the browser and container, and logout/sign-in behavior is stable.

## Part 5: Database Modeling

- [x] Identify entities for users, boards, columns, cards, and AI conversations.
- [x] Save the proposed JSON/database schema in `docs/`.
- [x] Document SQLite, board ownership, fixed-column behavior, and migration approach.
- [x] Obtain user sign-off before implementation.

**Tests:** Schema validation or a reviewed JSON example for a complete board.

**Success criteria:** The schema supports one board per user, renamable columns, card ordering, and future multi-user support.

## Part 6: Backend Board APIs

- [x] Create SQLite initialization and a new database when absent.
- [x] Add seed data for the demo board and the MVP user.
- [x] Implement board read and update APIs for a given user.
- [x] Implement card create, edit, delete, and move operations.
- [x] Implement column rename operations.
- [x] Keep fixed-column membership enforced.

**Tests:** FastAPI unit/integration tests for database creation, CRUD operations, move/reorder behavior, ownership, not-found cases, and invalid updates.

**Success criteria:** Board state persists across restart, and every API operation leaves valid column/card data.

## Part 7: Frontend and Backend Integration

- [x] Replace frontend in-memory initial data and mutations with API calls.
- [x] Add loading and error states appropriate to the existing UI.
- [x] Refresh board state after successful mutations.
- [x] Preserve drag-and-drop ordering and column rename behavior.
- [x] Show card moves optimistically, reconcile with the API response, and roll back with an error if saving fails.
- [x] Add API integration tests and update E2E tests.

**Tests:** Component integration tests with mocked API responses; FastAPI-to-frontend E2E workflows for login, card CRUD, rename, and move.

**Success criteria:** Board changes persist after reload and remain consistent with database state.

**Latest verification (2026-12-01):** 12 backend tests and 15 frontend unit tests pass; lint, TypeScript, and the production build pass. All 9 Playwright E2E cases are registered, but a full browser run is blocked on this host because Chromium is unavailable. Manual browser checks covered the board flows, persistence, and optimistic-move rollback. See [SNAGGING.md](./SNAGGING.md) for the tooling limitation and other historical snags.

## Part 8: Anthropic AI Connectivity

- [x] Add Anthropic API client configuration.
- [x] Use model `claude-sonnet-5-5`.
- [x] Read `ANTHROPIC_API_KEY` from `.env`.
- [x] Add a backend connectivity check.
- [x] Test with a simple `2+2` prompt.
- [x] Do not expose API keys or raw credentials in frontend code or responses.

**Tests:** Mocked client unit tests and a separately enabled live connectivity test.

**Success criteria:** Backend receives a valid response to `2+2`, errors are reported clearly, and no secret is committed or sent by the frontend.

## Part 9: Board-Aware Structured AI Responses

- [x] Send board JSON, the current user question, and conversation history to Anthropic.
- [x] Request Structured Outputs containing a user-facing response and an optional complete or targeted board update.
- [x] Validate and normalize model output before applying it.
- [x] Add create/edit/move/delete operations represented by the structured update.
- [x] Append AI and user messages to conversation history.
- [x] Reject invalid card or column references.

**Tests:** Unit tests for prompt payload assembly, valid Structured Outputs, malformed output, invalid updates, multiple cards, and conversation-history boundaries.

**Success criteria:** Valid AI instructions update the board atomically; invalid or unrelated instructions do not corrupt board state.

## Part 10: AI Chat Panel

- [x] Add a chat panel aligned with the existing visual palette. It sits full-width below the header rather than as a sidebar, so the board columns keep their width (see [SNAGGING.md](./SNAGGING.md)).
- [x] Display user and assistant messages.
- [x] Submit questions to the backend with the active conversation.
- [x] Apply Structured Output board updates through existing backend APIs or one validated board-update API.
- [x] Refresh the board automatically after an AI update.
- [x] Add loading, empty, and error states.

**Tests:** Component tests for chat rendering and submission; mocked structured-update tests; E2E tests for chat response and automatic board refresh.

**Success criteria:** Users can chat naturally, AI-requested card changes appear immediately, and ordinary chat responses do not mutate the board.

## Part 11: Multi-User Project Management

- [x] Server-side authentication: scrypt password hashes, HttpOnly session cookies, register/login/logout, profile and password changes. The API derives identity from the session, closing the Part 4 security gap.
- [x] Schema v2 migration that preserves existing v1 data (verified on a copy of the real `data/kanban.sqlite3`).
- [x] Multiple boards per user with create, rename, describe, and delete.
- [x] Sharing with owner/editor/viewer roles, user search, role changes, removal, and leaving.
- [x] Columns can be added, deleted (at least one remains), and reordered.
- [x] Cards gain priority, due date, assignee (board members only), and labels; card comments; per-board activity feed.
- [x] AI chat per board and per user; the assistant can set the new card fields.
- [x] Notifications (bell with unread badge) for shares, role changes, assignments, and comments on your cards.
- [x] "My work" view: open cards assigned to you across all boards, grouped by due date, linking back to the card.
- [x] Modern UI revamp (see Current UI Design Decisions) with search/priority/assignee filters and board stats.
- [x] Periodic refresh: the board, boards sidebar, My work, and notifications re-fetch every minute while the tab is visible, without overwriting in-progress saves or drags.

**Tests:** Backend: 76 pytest tests across auth, boards/sharing, cards/comments, database migrations, and AI (99% line coverage with `--cov=app`). Frontend: 73 Vitest tests (about 96% of component lines, including the periodic refresh and its stale-result guard) and 17 independent Playwright tests covering auth, board editing, column reordering, drag-and-drop with rollback, My work, and a two-browser sharing flow.

**Latest verification (2026-12-08):** All suites pass (an earlier 15-test Playwright run also passed 45/45 with `--repeat-each=3`). Desktop and 390px mobile layouts were checked by screenshot. Lint, TypeScript, and the static build pass. The Docker image builds and serves the app; login and board listing work through it.

**Possible next steps:** card due-date reminders and board templates.


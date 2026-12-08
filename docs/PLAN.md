# Project Management MVP Plan

## Scope

- Next.js frontend, Python FastAPI backend, SQLite database, and Docker packaging.
- One hardcoded MVP user (`user` / `password`) and one board per user.
- Five fixed columns, including ability to rename them.
- Cards support create, edit, delete, and drag-and-drop move.
- Anthropic Claude Sonnet 5.5 powers a backend chat endpoint. Use the Anthropic catalog identifier supplied by the user: `claude-sonnet-5-5`.
- API keys come from `.env` at the project root.

## Current UI Design Decisions

- The user-approved redesign uses [candidate.css](../frontend/src/app/candidate.css) as visual inspiration; that candidate file is not imported or modified.
- Use Georgia/Times typography, warm paper surfaces, and muted olive, lavender, and plum accents. The concrete design tokens are in [globals.css](../frontend/src/app/globals.css).
- Keep the board responsive and retain its existing interactions. Do not copy the candidate's fixed-width/float layout or depend on its remote image assets.
- Card actions use pencil and trash icons with accessible button names; do not restore the former “Edit” and “Remove” labels.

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

**Security boundary:** Sign-in is a client-side MVP demo gate, not server-side authentication or API authorization. Secure multi-user use requires server-validated authentication and deriving identity from the authenticated request; see [DATABASE.md](./DATABASE.md#authentication-boundary).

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
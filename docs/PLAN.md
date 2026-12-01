# Project Management MVP Plan

## Scope

- Next.js frontend, Python FastAPI backend, SQLite database, and Docker packaging.
- One hardcoded MVP user (`user` / `password`) and one board per user.
- Five fixed columns, including ability to rename them.
- Cards support create, edit, delete, and drag-and-drop move.
- Anthropic Claude Sonnet 5.5 powers a backend chat endpoint. Use the Anthropic catalog identifier supplied by the user: `claude-sonnet-5-5`.
- API keys come from `.env` at the project root.
- Preserve the existing frontend visual design and color scheme.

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
- [x] Add a FastAPI health or hello-world endpoint.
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

**Tests:** Vitest component and board-state tests; Playwright browser checks; static build verification; FastAPI root and asset checks.

**Success criteria:** `/` serves the demo board from the Docker container; board interactions work in the browser; backend and frontend tests pass.

## Part 4: Sign-In Experience

- [ ] Add a sign-in page or modal for `/`.
- [ ] Accept only `user` / `password` for the MVP.
- [ ] Prevent board rendering until sign-in succeeds.
- [ ] Add an explicit sign-out action.
- [ ] Keep the implementation simple and suitable for replacing with real authentication later.

**Tests:** Valid login succeeds; invalid credentials fail; unauthenticated board access is blocked; logout returns to sign-in; unit and Playwright coverage.

**Success criteria:** The dummy credentials work consistently in the browser and container, and logout/sign-in behavior is stable.

## Part 5: Database Modeling

- [ ] Identify entities for users, boards, columns, cards, and AI conversations.
- [ ] Save the proposed JSON/database schema in `docs/`.
- [ ] Document SQLite, board ownership, fixed-column behavior, and migration approach.
- [ ] Obtain user sign-off before implementation.

**Tests:** Schema validation or a reviewed JSON example for a complete board.

**Success criteria:** The schema supports one board per user, renamable columns, card ordering, and future multi-user support.

## Part 6: Backend Board APIs

- [ ] Create SQLite initialization and a new database when absent.
- [ ] Add seed data for the demo board and the MVP user.
- [ ] Implement board read and update APIs for a given user.
- [ ] Implement card create, edit, delete, and move operations.
- [ ] Implement column rename operations.
- [ ] Keep fixed-column membership enforced.

**Tests:** FastAPI unit/integration tests for database creation, CRUD operations, move/reorder behavior, ownership, not-found cases, and invalid updates.

**Success criteria:** Board state persists across restart, and every API operation leaves valid column/card data.

## Part 7: Frontend and Backend Integration

- [ ] Replace frontend in-memory initial data and mutations with API calls.
- [ ] Add loading and error states appropriate to the existing UI.
- [ ] Refresh board state after successful mutations.
- [ ] Preserve drag-and-drop ordering and column rename behavior.
- [ ] Add API integration tests and update E2E tests.

**Tests:** Component integration tests with mocked API responses; FastAPI-to-frontend E2E workflows for login, card CRUD, rename, and move.

**Success criteria:** Board changes persist after reload and remain consistent with database state.

## Part 8: Anthropic AI Connectivity

- [ ] Add Anthropic API client configuration.
- [ ] Use model `claude-sonnet-5-5`.
- [ ] Read `ANTHROPIC_API_KEY` from `.env`.
- [ ] Add a backend connectivity check.
- [ ] Test with a simple `2+2` prompt.
- [ ] Do not expose API keys or raw credentials in frontend code or responses.

**Tests:** Mocked client unit tests and a separately enabled live connectivity test.

**Success criteria:** Backend receives a valid response to `2+2`, errors are reported clearly, and no secret is committed or sent by the frontend.

## Part 9: Board-Aware Structured AI Responses

- [ ] Send board JSON, the current user question, and conversation history to Anthropic.
- [ ] Request Structured Outputs containing a user-facing response and an optional complete or targeted board update.
- [ ] Validate and normalize model output before applying it.
- [ ] Add create/edit/move/delete operations represented by the structured update.
- [ ] Append AI and user messages to conversation history.
- [ ] Reject invalid card or column references.

**Tests:** Unit tests for prompt payload assembly, valid Structured Outputs, malformed output, invalid updates, multiple cards, and conversation-history boundaries.

**Success criteria:** Valid AI instructions update the board atomically; invalid or unrelated instructions do not corrupt board state.

## Part 10: AI Chat Sidebar

- [ ] Add a sidebar chat widget aligned with the existing visual palette.
- [ ] Display user and assistant messages.
- [ ] Submit questions to the backend with the active conversation.
- [ ] Apply Structured Output board updates through existing backend APIs or one validated board-update API.
- [ ] Refresh the board automatically after an AI update.
- [ ] Add loading, empty, and error states.

**Tests:** Component tests for chat rendering and submission; mocked structured-update tests; E2E tests for chat response and automatic board refresh.

**Success criteria:** Users can chat naturally, AI-requested card changes appear immediately, and ordinary chat responses do not mutate the board.
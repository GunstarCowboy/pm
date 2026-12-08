# Frontend

## Stack

- Next.js 16 App Router
- React 19
- TypeScript
- Tailwind CSS 4
- dnd-kit for drag and drop
- Vitest and Testing Library for unit/component tests
- Playwright for browser tests

## Structure

- `src/app/page.tsx` renders `AuthGate`; `src/app/globals.css` holds design tokens and shared `.field`/`.btn-*` classes (inside cascade layers so Tailwind utilities still win).
- `src/components/AuthGate.tsx` checks the session (`/api/auth/me`) and shows sign-in/registration or the `Workspace`.
- `src/components/Workspace.tsx` is the app shell: sidebar of owned and shared boards, new-board and account-settings dialogs, and the selected board (remembered in `localStorage`).
- `src/components/KanbanBoard.tsx` owns board state, the save queue (`runMutation`), filters, drag-and-drop, and opens the dialogs and drawers.
- `src/components/KanbanColumn.tsx` and `KanbanCard.tsx` render columns (inline rename, quick add, delete) and card summaries; clicking a card opens `CardDetail.tsx` (fields, labels, comments).
- `src/components/MyWork.tsx` lists the user's open assigned cards across boards, grouped by due date; clicking one opens the board with that card's dialog (`KanbanBoard`'s `initialCardId`).
- `src/components/NotificationBell.tsx` sits in the sidebar header; opening it marks notifications read, and clicking one opens its board and card. `src/test/setup.ts` gives it a default empty mock response.
- `src/components/ShareDialog.tsx`, `ActivityDrawer.tsx`, and `BoardChat.tsx` handle sharing, the activity feed, and the AI assistant.
- `src/components/ui.tsx` contains icons, `Avatar`, `PriorityBadge`, `Modal`, `Drawer`, and `ErrorText`.
- `src/lib/api.ts` wraps every backend endpoint; `src/lib/errors.ts` holds `ApiError`/`errorMessage`; `src/lib/kanban.ts` holds types, filters, date helpers, and `moveCard`; `src/lib/usePeriodicRefresh.ts` runs a callback once a minute while the tab is visible.
- `src/test/` holds the Vitest setup, fixtures, and `api-mock.ts`. `tests/` holds the Playwright specs and helpers.

## Behavior

- Users register or sign in (demo: `user` / `password`); the session cookie survives reloads.
- Viewers get a read-only board but can comment. Editors can change everything except sharing. Owners also manage members and can delete the board.
- Card changes made in the card dialog save per field. Saves are queued in order; drag moves are optimistic and roll back on failure.
- The assistant drawer is only shown to editors and owners; its responses replace the board state.
- The board, boards sidebar, My work, and notification bell refresh every minute so other users' changes appear without a reload. The board skips a refresh while a save, drag, or chat reply is in progress, and drops the result if a save started meanwhile. Open card dialogs and column title inputs keep the text being typed; columns are keyed by `id:title` so remote renames show.

## Commands

- `npm run dev`: run the Next.js development server.
- `npm run build`: create the production build.
- `npm run lint`: run ESLint.
- `npm run test:unit`: run Vitest.
- `npm run test:e2e`: run Playwright (starts its own backend on :8001 and Next dev on :3000; each test registers its own user).
- `npm run test:all`: run unit and E2E tests.

## Implementation Guidance

- Use the palette tokens and the shared `.field`/`.btn-*` classes in `globals.css` for new UI.
- Next.js is configured for static export; the Docker image serves `out/` through FastAPI.
- Local frontend development uses `NEXT_PUBLIC_API_BASE_URL` to reach FastAPI; the static Docker build uses same-origin API paths.
- Use existing dnd-kit patterns for drag and drop.
- Prefer existing components, `ui.tsx` primitives, and `src/lib/kanban.ts` helpers before adding abstractions.
- Component tests mock `@/lib/api` with `vi.mock("@/lib/api", () => import("@/test/api-mock"))`.
- Run the smallest relevant test command after changes, then broader tests for final verification.

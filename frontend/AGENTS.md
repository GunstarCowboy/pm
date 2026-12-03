# Frontend

## Stack

- Next.js 16 App Router
- React 19
- TypeScript
- Tailwind CSS 4
- dnd-kit for drag and drop
- Vitest and Testing Library for unit/component tests
- Playwright for browser tests

## Existing Structure

- `src/app/page.tsx` renders `AuthGate`, which shows the sign-in form and then `KanbanBoard`.
- `src/app/layout.tsx` provides the app shell and global styles.
- `src/app/globals.css` contains design tokens and global visual styles.
- `src/components/KanbanBoard.tsx` owns board state and drag-and-drop coordination.
- `src/components/KanbanColumn.tsx` renders a droppable column and its card form.
- `src/components/KanbanCard.tsx` renders sortable card content and delete actions.
- `src/components/NewCardForm.tsx` creates cards within a column.
- `src/components/KanbanCardPreview.tsx` renders the drag overlay.
- `src/components/BoardChat.tsx` renders the AI chat panel below the header and loads the stored conversation.
- `src/lib/kanban.ts` defines board types and the `moveCard` helper.
- `src/lib/board-api.ts` wraps the FastAPI board and chat endpoints.
- `src/test/fixtures.ts` holds the demo board used by component tests.

## Current Behavior

- A new database starts with five fixed columns and eight cards.
- The root page gates the board behind a client-side demo sign-in (`user` / `password`).
- Signing out returns to the sign-in form; demo authentication is held in memory only.
- Board state loads from and saves to the FastAPI board API.
- Refreshing or signing out and back in reloads the board from SQLite.
- Columns can be renamed through inline inputs.
- Cards can be created, edited, deleted, reordered within a column, or moved between columns.
- Drag-and-drop uses pointer sensors and dnd-kit.
- The AI chat can create, edit, move, and delete cards; the board refreshes from the chat response. Board edits are locked while the chat is responding, and chat sending is locked while a board change is saving.

## Commands

- `npm run dev`: run the Next.js development server.
- `npm run build`: create the production build.
- `npm run lint`: run ESLint.
- `npm run test:unit`: run Vitest.
- `npm run test:e2e`: run Playwright (starts its own backend on :8001 and Next dev on :3000).
- `npm run test:all`: run unit and E2E tests.

## Implementation Guidance

- Preserve the existing palette and visual design unless the implementation plan specifies otherwise.
- Next.js is configured for static export; the Docker image serves `out/` through FastAPI.
- Local frontend development uses `NEXT_PUBLIC_API_BASE_URL` to reach FastAPI; the static Docker build uses same-origin API paths.
- Keep the one-board MVP simple.
- Use existing dnd-kit patterns for drag and drop.
- Prefer existing components and `src/lib/kanban.ts` helpers before adding abstractions.
- Run the smallest relevant test command after changes, then broader tests for final verification.

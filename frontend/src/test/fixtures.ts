import type { BoardData, BoardSummary, Card, Member, User } from "@/lib/kanban";

export const me: User = { id: "user-1", username: "user", display_name: "Demo User" };
export const alice: User = { id: "user-2", username: "alice", display_name: "Alice Anders" };

export const makeCard = (id: string, title: string, overrides: Partial<Card> = {}): Card => ({
  id,
  title,
  details: "",
  priority: null,
  due_date: null,
  assignee_id: null,
  labels: [],
  comment_count: 0,
  review_at: null,
  done_at: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...overrides,
});

export const members: Member[] = [
  { ...me, role: "owner" },
  { ...alice, role: "editor" },
];

/** A fresh, deep-copied board each call so tests cannot leak state. */
export const makeBoard = (overrides: Partial<BoardData> = {}): BoardData => ({
  id: "board-1",
  title: "Project Board",
  description: "Main project",
  role: "owner",
  members: members.map((member) => ({ ...member })),
  columns: [
    { id: "col-backlog", title: "Backlog", cardIds: ["card-1", "card-2"] },
    { id: "col-progress", title: "In Progress", cardIds: ["card-3"] },
    { id: "col-done", title: "Done", cardIds: ["card-4"] },
  ],
  cards: {
    "card-1": makeCard("card-1", "Align roadmap themes", {
      details: "Draft quarterly themes.",
      priority: "high",
      labels: ["strategy"],
      assignee_id: "user-2",
    }),
    "card-2": makeCard("card-2", "Gather customer signals", { due_date: "2020-01-01" }),
    "card-3": makeCard("card-3", "Design card layout", { priority: "low", comment_count: 2 }),
    "card-4": makeCard("card-4", "Ship marketing page"),
  },
  ...overrides,
});

export const makeSummary = (overrides: Partial<BoardSummary> = {}): BoardSummary => ({
  id: "board-1",
  title: "Project Board",
  description: "",
  role: "owner",
  owner: me,
  member_count: 2,
  card_count: 4,
  done_count: 1,
  updated_at: "2026-12-01T10:00:00Z",
  ...overrides,
});

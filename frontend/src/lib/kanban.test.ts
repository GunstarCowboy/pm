import { describe, expect, it } from "vitest";
import {
  cardMatchesFilter,
  dueStatus,
  emptyFilter,
  formatRelativeTime,
  isFilterActive,
  moveCard,
  type Column,
} from "@/lib/kanban";
import { makeCard } from "@/test/fixtures";

const columns: Column[] = [
  { id: "a", title: "A", cardIds: ["1", "2", "3"] },
  { id: "b", title: "B", cardIds: ["4"] },
];

describe("moveCard", () => {
  it("reorders within a column", () => {
    expect(moveCard(columns, "1", "3")[0].cardIds).toEqual(["2", "3", "1"]);
  });

  it("moves to the end when dropped on its own column", () => {
    expect(moveCard(columns, "1", "a")[0].cardIds).toEqual(["2", "3", "1"]);
  });

  it("moves before a card in another column", () => {
    const result = moveCard(columns, "2", "4");
    expect(result[0].cardIds).toEqual(["1", "3"]);
    expect(result[1].cardIds).toEqual(["2", "4"]);
  });

  it("appends when dropped on another column", () => {
    expect(moveCard(columns, "1", "b")[1].cardIds).toEqual(["4", "1"]);
  });

  it("returns the same columns for unknown ids or no-op moves", () => {
    expect(moveCard(columns, "missing", "a")).toBe(columns);
    expect(moveCard(columns, "1", "missing")).toBe(columns);
    expect(moveCard(columns, "1", "1")).toBe(columns);
  });
});

describe("cardMatchesFilter", () => {
  const card = makeCard("c", "Write launch copy", {
    details: "Hero and pricing sections",
    labels: ["Marketing"],
    priority: "high",
    assignee_id: "user-2",
  });

  it("matches text in title, details, and labels case-insensitively", () => {
    for (const query of ["launch", "PRICING", "market"]) {
      expect(cardMatchesFilter(card, { ...emptyFilter, query })).toBe(true);
    }
    expect(cardMatchesFilter(card, { ...emptyFilter, query: "budget" })).toBe(false);
  });

  it("filters by priority and assignee", () => {
    expect(cardMatchesFilter(card, { ...emptyFilter, priority: "high" })).toBe(true);
    expect(cardMatchesFilter(card, { ...emptyFilter, priority: "low" })).toBe(false);
    expect(cardMatchesFilter(card, { ...emptyFilter, assigneeId: "user-2" })).toBe(true);
    expect(cardMatchesFilter(card, { ...emptyFilter, assigneeId: "user-1" })).toBe(false);
    expect(cardMatchesFilter(card, { ...emptyFilter, assigneeId: "unassigned" })).toBe(false);
    expect(
      cardMatchesFilter(makeCard("d", "x"), { ...emptyFilter, assigneeId: "unassigned" })
    ).toBe(true);
  });

  it("reports whether any filter is active", () => {
    expect(isFilterActive(emptyFilter)).toBe(false);
    expect(isFilterActive({ ...emptyFilter, query: "  " })).toBe(false);
    expect(isFilterActive({ ...emptyFilter, priority: "low" })).toBe(true);
  });
});

describe("dates", () => {
  const today = new Date(2026, 11, 8, 15, 30);

  it("classifies due dates relative to today", () => {
    expect(dueStatus("2026-12-07", today)).toBe("overdue");
    expect(dueStatus("2026-12-08", today)).toBe("today");
    expect(dueStatus("2026-12-11", today)).toBe("soon");
    expect(dueStatus("2026-12-12", today)).toBe("later");
  });

  it("formats relative times", () => {
    const now = new Date("2026-12-08T12:00:00Z").getTime();
    expect(formatRelativeTime("2026-12-08T11:59:30Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-12-08T11:45:00Z", now)).toBe("15m ago");
    expect(formatRelativeTime("2026-12-08T09:00:00Z", now)).toBe("3h ago");
    expect(formatRelativeTime("2026-12-05T12:00:00Z", now)).toBe("3d ago");
  });
});

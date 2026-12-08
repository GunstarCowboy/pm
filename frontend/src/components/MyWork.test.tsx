import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MyWork } from "@/components/MyWork";
import * as api from "@/lib/api";
import type { AssignedCard } from "@/lib/kanban";
import { makeCard } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const isoDate = (offsetDays: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
};

const item = (id: string, title: string, overrides = {}): AssignedCard => ({
  card: makeCard(id, title, overrides),
  board_id: "board-1",
  board_title: "Project Board",
  column_id: "col-backlog",
  column_title: "Backlog",
});

describe("MyWork", () => {
  it("groups assigned cards by due date", async () => {
    vi.mocked(api.listMyCards).mockResolvedValue([
      item("c1", "Late task", { due_date: isoDate(-2), priority: "urgent" }),
      item("c2", "Today task", { due_date: isoDate(0) }),
      item("c3", "Soon task", { due_date: isoDate(2) }),
      item("c4", "Later task", { due_date: isoDate(30) }),
      item("c5", "Someday task"),
    ]);
    render(<MyWork onOpenCard={vi.fn()} />);

    const groups: [string, string][] = [
      ["Overdue", "Late task"],
      ["Due today", "Today task"],
      ["Due in the next 3 days", "Soon task"],
      ["Later", "Later task"],
      ["No due date", "Someday task"],
    ];
    for (const [group, title] of groups) {
      const section = await screen.findByRole("region", { name: group });
      expect(within(section).getAllByRole("listitem")).toHaveLength(1);
      expect(within(section).getByText(title)).toBeInTheDocument();
    }
    const overdue = screen.getByRole("region", { name: "Overdue" });
    expect(within(overdue).getByText("urgent")).toBeInTheDocument();
    expect(within(overdue).getByText("Project Board · Backlog")).toBeInTheDocument();
  });

  it("opens a card on its board", async () => {
    vi.mocked(api.listMyCards).mockResolvedValue([item("c1", "Do it")]);
    const onOpenCard = vi.fn();
    render(<MyWork onOpenCard={onOpenCard} />);
    await userEvent.click(await screen.findByRole("button", { name: /Do it/ }));
    expect(onOpenCard).toHaveBeenCalledWith("board-1", "c1");
  });

  it("shows empty and error states", async () => {
    vi.mocked(api.listMyCards).mockResolvedValueOnce([]);
    const { unmount } = render(<MyWork onOpenCard={vi.fn()} />);
    expect(await screen.findByText("Nothing assigned to you")).toBeInTheDocument();
    unmount();

    vi.mocked(api.listMyCards).mockRejectedValueOnce(new Error("Server down"));
    render(<MyWork onOpenCard={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Server down");
  });
});

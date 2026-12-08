import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BoardReports } from "@/components/BoardReports";
import * as api from "@/lib/api";
import type { BoardReports as Reports, ReportCard } from "@/lib/kanban";
import { me } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const card = (id: string, title: string, days: number | null): ReportCard => ({
  id,
  title,
  column_title: "Backlog",
  assignee_id: null,
  priority: null,
  due_date: null,
  days,
});

const columns = [
  { id: "col-a", title: "Backlog", count: 2 },
  { id: "col-b", title: "Review", count: 1 },
  { id: "col-c", title: "Done", count: 1 },
];

const makeReports = (overrides: Partial<Reports> = {}): Reports => ({
  generated_at: "2026-12-08T12:00:00Z",
  days: 90,
  since: "2026-09-09T12:00:00Z",
  review_column_id: "col-b",
  done_column_id: "col-c",
  snapshot: {
    total: 4,
    open: 3,
    done: 1,
    columns,
    open_by_priority: { urgent: 0, high: 1, medium: 0, low: 0, none: 2 },
  },
  workload: [
    { user: me, open: 2, high_priority: 1, overdue: 1 },
    { user: null, open: 1, high_priority: 0, overdue: 0 },
  ],
  due: { overdue: 1, due_this_week: 0, later: 0, no_date: 2, overdue_cards: [card("card-1", "Late task", 3)] },
  throughput: [
    { week_start: "2026-11-30", count: 0 },
    { week_start: "2026-12-07", count: 1 },
  ],
  cycle_time: {
    completed: 1,
    missing_done_time: 2,
    lead: { count: 1, median_days: 4.5, p85_days: 4.5 },
    review: { count: 1, median_days: 0.5, p85_days: 0.5 },
    by_priority: [{ key: "none", user: null, count: 1, median_days: 4.5 }],
    by_assignee: [{ key: me.id, user: me, count: 1, median_days: 4.5 }],
  },
  review_queue: [card("card-2", "Needs review", null)],
  aging: { buckets: [{ label: "Under 1 week", count: 3 }], stale: [] },
  labels: [],
  collaboration: { activity: [{ user: me, count: 5 }], most_discussed: [] },
  flow: {
    time_in_column: [
      { id: "col-a", title: "Backlog", stays: 1, average_days: 2 },
      { id: "col-b", title: "Review", stays: 0, average_days: null },
    ],
    reopened: 1,
    completed_by: [{ user: me, count: 1 }],
    cumulative: [
      { date: "2026-12-07", counts: [3, 0, 0] },
      { date: "2026-12-08", counts: [2, 1, 1] },
    ],
  },
  ...overrides,
});

const renderReports = () => {
  const handlers = { onClose: vi.fn(), onOpenCard: vi.fn() };
  render(<BoardReports boardId="board-1" {...handlers} />);
  return handlers;
};

describe("BoardReports", () => {
  it("shows each report for the selected period", async () => {
    vi.mocked(api.getReports).mockResolvedValue(makeReports());
    renderReports();

    expect(await screen.findByText("Board snapshot")).toBeInTheDocument();
    expect(api.getReports).toHaveBeenCalledWith("board-1", 90);
    for (const title of ["Workload", "Due dates", "Throughput", "Cycle time", "Review queue", "Labels", "Flow"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    expect(screen.getByText("25%")).toBeInTheDocument();
    expect(screen.getByText(/2 done cards have no finish time/)).toBeInTheDocument();
    expect(screen.getByText("Created to done, median").nextSibling).toHaveTextContent("4.5 days");
    expect(screen.getByText("3 days late")).toBeInTheDocument();
    expect(screen.getByText("unknown")).toBeInTheDocument();
    expect(screen.getByText("No cards have labels.")).toBeInTheDocument();
    // The latest week is described until another is hovered.
    expect(screen.getByText(/Week of .*: 1 done/)).toBeInTheDocument();
    await userEvent.hover(screen.getAllByRole("img", { name: /: 0 done/ })[0]);
    expect(screen.getByText(/Week of .*: 0 done/)).toBeInTheDocument();
    const flowTable = screen.getByText("Show as table").closest("details")!;
    expect(within(flowTable).getAllByRole("row")).toHaveLength(3);
  });

  it("reloads when the period changes", async () => {
    vi.mocked(api.getReports).mockResolvedValue(makeReports());
    renderReports();
    await screen.findByText("Board snapshot");

    vi.mocked(api.getReports).mockResolvedValue(makeReports({ days: 30 }));
    await userEvent.selectOptions(screen.getByLabelText("Period"), "30");
    expect(api.getReports).toHaveBeenLastCalledWith("board-1", 30);
    expect(await screen.findByText("Last 30 days.")).toBeInTheDocument();
  });

  it("opens a listed card", async () => {
    vi.mocked(api.getReports).mockResolvedValue(makeReports());
    const handlers = renderReports();
    await userEvent.click(await screen.findByRole("button", { name: /Late task/ }));
    expect(handlers.onOpenCard).toHaveBeenCalledWith("card-1");
  });

  it("shows load errors", async () => {
    vi.mocked(api.getReports).mockRejectedValue(new api.ApiError("Board not found.", 404));
    renderReports();
    expect(await screen.findByRole("alert")).toHaveTextContent("Board not found.");
  });
});

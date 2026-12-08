import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanBoard } from "@/components/KanbanBoard";
import * as api from "@/lib/api";
import type { BoardData, Card } from "@/lib/kanban";
import { makeBoard, makeCard, me } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const renderBoard = (board: BoardData = makeBoard()) => {
  vi.mocked(api.getBoard).mockResolvedValue(board);
  const onBoardsChanged = vi.fn();
  render(<KanbanBoard boardId={board.id} user={me} onBoardsChanged={onBoardsChanged} />);
  return { onBoardsChanged };
};

const column = (id: string) => screen.getByTestId(`column-${id}`);

describe("KanbanBoard", () => {
  beforeEach(() => {
    vi.mocked(api.listComments).mockResolvedValue([]);
    vi.mocked(api.getChatMessages).mockResolvedValue([]);
    vi.mocked(api.listActivity).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders columns, cards, and card metadata from the API", async () => {
    renderBoard();
    expect(await screen.findByLabelText("Board title")).toHaveValue("Project Board");
    expect(screen.getByLabelText("Board description")).toHaveValue("Main project");
    const backlog = column("col-backlog");
    expect(within(backlog).getByText("Align roadmap themes")).toBeInTheDocument();
    expect(within(backlog).getByText("strategy")).toBeInTheDocument();
    expect(within(backlog).getByText("high")).toBeInTheDocument();
    expect(within(backlog).getByTitle("Alice Anders")).toBeInTheDocument();
    expect(within(column("col-progress")).getByLabelText("2 comments")).toBeInTheDocument();
    // card-2 is overdue (2020) and not in the last column.
    expect(screen.getByText("Overdue").nextSibling).toHaveTextContent("1");
    expect(screen.getByText("Done").nextSibling).toHaveTextContent("25%");
  });

  it("shows a retry when the board fails to load", async () => {
    vi.mocked(api.getBoard).mockRejectedValueOnce(new Error("Network down"));
    render(<KanbanBoard boardId="board-1" user={me} onBoardsChanged={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Network down");
    vi.mocked(api.getBoard).mockResolvedValue(makeBoard());
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByLabelText("Board title")).toBeInTheDocument();
  });

  it("renames the board and column inline", async () => {
    const { onBoardsChanged } = renderBoard();
    vi.mocked(api.updateBoard).mockResolvedValue(makeBoard({ title: "Renamed board" }));
    vi.mocked(api.renameColumn).mockResolvedValue({
      id: "col-backlog",
      title: "Queue",
      cardIds: ["card-1", "card-2"],
    });

    const title = await screen.findByLabelText("Board title");
    await userEvent.clear(title);
    await userEvent.type(title, "Renamed board{Enter}");
    expect(api.updateBoard).toHaveBeenCalledWith("board-1", { title: "Renamed board" });
    await waitFor(() => expect(screen.getByLabelText("Board title")).toHaveValue("Renamed board"));
    expect(onBoardsChanged).toHaveBeenCalled();

    const columnTitle = within(column("col-backlog")).getByLabelText("Column title");
    await userEvent.clear(columnTitle);
    await userEvent.type(columnTitle, "Queue{Enter}");
    expect(api.renameColumn).toHaveBeenCalledWith("board-1", "col-backlog", "Queue");
  });

  it("reverts a failed rename and shows the error", async () => {
    renderBoard();
    vi.mocked(api.renameColumn).mockRejectedValue(new Error("Column title cannot be blank."));
    const columnTitle = within(await screen.findByTestId("column-col-backlog")).getByLabelText("Column title");
    await userEvent.clear(columnTitle);
    await userEvent.type(columnTitle, "Bad{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Column title cannot be blank.");
    expect(columnTitle).toHaveValue("Backlog");
  });

  it("adds a card with the quick-add form", async () => {
    renderBoard();
    vi.mocked(api.createCard).mockResolvedValue(makeCard("card-new", "Write tests"));
    const backlog = await screen.findByTestId("column-col-backlog");
    await userEvent.click(within(backlog).getByRole("button", { name: "Add a card" }));
    await userEvent.type(within(backlog).getByPlaceholderText("Card title"), "Write tests{Enter}");
    expect(api.createCard).toHaveBeenCalledWith("board-1", "col-backlog", "Write tests");
    expect(await within(backlog).findByText("Write tests")).toBeInTheDocument();
    expect(within(backlog).getByText("3")).toBeInTheDocument();
  });

  it("adds and deletes columns", async () => {
    renderBoard();
    vi.mocked(api.createColumn).mockResolvedValue({ id: "col-new", title: "Blocked", cardIds: [] });
    vi.mocked(api.deleteColumn).mockResolvedValue(undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);

    await userEvent.click(await screen.findByRole("button", { name: "Add column" }));
    await userEvent.type(screen.getByLabelText("New column title"), "Blocked{Enter}");
    expect(await screen.findByTestId("column-col-new")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Delete column Backlog" }));
    expect(window.confirm).toHaveBeenCalledWith("Delete “Backlog” and its 2 card(s)?");
    await waitFor(() => expect(screen.queryByTestId("column-col-backlog")).not.toBeInTheDocument());
    expect(screen.queryByText("Align roadmap themes")).not.toBeInTheDocument();
  });

  it("moves columns left and right", async () => {
    renderBoard();
    const moved = makeBoard();
    moved.columns = [moved.columns[1], moved.columns[0], moved.columns[2]];
    vi.mocked(api.moveColumn).mockResolvedValue(moved);

    await screen.findByTestId("column-col-backlog");
    expect(screen.getByRole("button", { name: "Move column Backlog left" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move column Done right" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Move column Backlog right" }));

    expect(api.moveColumn).toHaveBeenCalledWith("board-1", "col-backlog", 1);
    await waitFor(() =>
      expect(screen.getAllByTestId(/^column-/).map((el) => el.dataset.testid)).toEqual([
        "column-col-progress",
        "column-col-backlog",
        "column-col-done",
      ])
    );
  });

  it("filters cards by search, priority, and assignee", async () => {
    renderBoard();
    const search = await screen.findByPlaceholderText("Search cards");
    await userEvent.type(search, "STRATEGY");
    expect(screen.getByText("Align roadmap themes")).toBeInTheDocument();
    expect(screen.queryByText("Gather customer signals")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText("Gather customer signals")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Filter by priority"), "low");
    expect(screen.getByText("Design card layout")).toBeInTheDocument();
    expect(screen.queryByText("Align roadmap themes")).not.toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Filter by priority"), "");
    await userEvent.selectOptions(screen.getByLabelText("Filter by assignee"), "user-2");
    expect(screen.getByText("Align roadmap themes")).toBeInTheDocument();
    expect(screen.queryByText("Ship marketing page")).not.toBeInTheDocument();
  });

  it("opens card details, edits fields, and deletes the card", async () => {
    renderBoard();
    vi.mocked(api.updateCard).mockImplementation(async (_board, cardId, changes) => ({
      ...makeBoard().cards[cardId],
      ...changes,
    }));
    vi.mocked(api.deleteCard).mockResolvedValue(undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);

    await userEvent.click(await screen.findByRole("button", { name: "Open Gather customer signals" }));
    const dialog = screen.getByRole("dialog", { name: "Card: Gather customer signals" });

    await userEvent.selectOptions(within(dialog).getByLabelText("Priority"), "urgent");
    expect(api.updateCard).toHaveBeenLastCalledWith("board-1", "card-2", { priority: "urgent" });
    expect(await within(column("col-backlog")).findByText("urgent")).toBeInTheDocument();

    await userEvent.selectOptions(within(dialog).getByLabelText("Assignee"), "user-1");
    expect(api.updateCard).toHaveBeenLastCalledWith("board-1", "card-2", { assignee_id: "user-1" });

    await userEvent.type(within(dialog).getByLabelText("Add label"), "research{Enter}");
    expect(api.updateCard).toHaveBeenLastCalledWith("board-1", "card-2", { labels: ["research"] });
    // Saving re-renders the board; focus must stay where the user is typing.
    await waitFor(() => expect(within(dialog).getByLabelText("Add label")).toHaveValue(""));
    expect(within(dialog).getByLabelText("Add label")).toHaveFocus();

    const details = within(dialog).getByLabelText("Card details");
    await userEvent.type(details, "Interview five customers.");
    await userEvent.click(within(dialog).getByLabelText("Priority"));
    expect(api.updateCard).toHaveBeenLastCalledWith("board-1", "card-2", {
      details: "Interview five customers.",
    });

    await userEvent.click(within(dialog).getByRole("button", { name: "Delete card" }));
    expect(api.deleteCard).toHaveBeenCalledWith("board-1", "card-2");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText("Gather customer signals")).not.toBeInTheDocument();
  });

  it("moves a card through the status select", async () => {
    renderBoard();
    const moved = makeBoard();
    moved.columns[0].cardIds = ["card-2"];
    moved.columns[2].cardIds = ["card-4", "card-1"];
    vi.mocked(api.moveCard).mockResolvedValue(moved);

    await userEvent.click(await screen.findByRole("button", { name: "Open Align roadmap themes" }));
    await userEvent.selectOptions(screen.getByLabelText("Status"), "col-done");

    expect(api.moveCard).toHaveBeenCalledWith("board-1", "card-1", "col-done", 1);
    await waitFor(() =>
      expect(within(column("col-done")).getByText("Align roadmap themes")).toBeInTheDocument()
    );
  });

  it("is read-only for viewers", async () => {
    renderBoard(makeBoard({ role: "viewer" }));
    expect(await screen.findByRole("heading", { name: "Project Board" })).toBeInTheDocument();
    expect(screen.getByText("View only")).toBeInTheDocument();
    expect(screen.queryByLabelText("Board title")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Column title")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a card" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add column" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Assistant" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Open Align roadmap themes" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Priority")).toBeDisabled();
    expect(within(dialog).queryByRole("button", { name: "Delete card" })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Write a comment")).toBeEnabled();
  });

  it("applies the assistant's board update", async () => {
    const { onBoardsChanged } = renderBoard();
    const updated = makeBoard();
    updated.cards["card-1"] = { ...updated.cards["card-1"], title: "Updated by AI" };
    vi.mocked(api.chatWithBoard).mockResolvedValue({ response: "Done.", board: updated });

    await userEvent.click(await screen.findByRole("button", { name: "Assistant" }));
    await userEvent.type(screen.getByLabelText("Ask the board assistant"), "Rename card one{Enter}");

    expect(await screen.findByText("Updated by AI")).toBeInTheDocument();
    expect(onBoardsChanged).toHaveBeenCalled();
  });

  it("opens the activity feed", async () => {
    renderBoard();
    vi.mocked(api.listActivity).mockResolvedValue([
      { id: 1, user: me, message: "created the board", created_at: new Date().toISOString() },
    ]);
    await userEvent.click(await screen.findByRole("button", { name: "Activity" }));
    const drawer = screen.getByRole("complementary", { name: "Activity" });
    expect(await within(drawer).findByText("created the board")).toBeInTheDocument();
    expect(within(drawer).getByText("just now")).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole("button", { name: "Close activity" }));
    expect(screen.queryByRole("complementary", { name: "Activity" })).not.toBeInTheDocument();
  });

  it("queues saves made while another is in flight instead of dropping them", async () => {
    renderBoard();
    let resolveFirst: (value: Card) => void = () => {};
    vi.mocked(api.updateCard)
      .mockReturnValueOnce(new Promise((r) => (resolveFirst = r)))
      .mockImplementation(async (_board, cardId, changes) => ({ ...makeBoard().cards[cardId], ...changes }));

    await userEvent.click(await screen.findByRole("button", { name: "Open Gather customer signals" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Card details"), "Notes");
    await userEvent.selectOptions(within(dialog).getByLabelText("Priority"), "urgent");

    expect(screen.getByRole("main")).toHaveAttribute("aria-busy", "true");
    expect(api.updateCard).toHaveBeenCalledTimes(1);
    expect(api.updateCard).toHaveBeenCalledWith("board-1", "card-2", { details: "Notes" });

    await act(async () => resolveFirst({ ...makeBoard().cards["card-2"], details: "Notes" }));
    await waitFor(() =>
      expect(api.updateCard).toHaveBeenLastCalledWith("board-1", "card-2", { priority: "urgent" })
    );
    await waitFor(() => expect(screen.getByRole("main")).toHaveAttribute("aria-busy", "false"));
    expect(within(column("col-backlog")).getByText("urgent")).toBeInTheDocument();
  });

  it("refreshes the board every minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBoard();
    await screen.findByLabelText("Board title");
    const board = makeBoard();
    board.columns[0] = { ...board.columns[0], title: "Queue" };
    vi.mocked(api.getBoard).mockResolvedValue(board);

    await act(() => vi.advanceTimersByTimeAsync(60_000));

    expect(within(column("col-backlog")).getByLabelText("Column title")).toHaveValue("Queue");
  });

  it("discards a refresh that a save overtook", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderBoard();
    const backlog = await screen.findByTestId("column-col-backlog");
    let finishRefresh!: (board: BoardData) => void;
    vi.mocked(api.getBoard).mockReturnValue(new Promise((resolve) => (finishRefresh = resolve)));
    await act(() => vi.advanceTimersByTimeAsync(60_000));

    vi.mocked(api.createCard).mockResolvedValue(makeCard("card-new", "Write tests"));
    await user.click(within(backlog).getByRole("button", { name: "Add a card" }));
    await user.type(within(backlog).getByPlaceholderText("Card title"), "Write tests{Enter}");
    expect(await within(backlog).findByText("Write tests")).toBeInTheDocument();

    await act(async () => finishRefresh(makeBoard()));
    expect(within(backlog).getByText("Write tests")).toBeInTheDocument();
  });
});

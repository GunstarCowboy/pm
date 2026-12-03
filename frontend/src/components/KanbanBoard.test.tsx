import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanBoard } from "@/components/KanbanBoard";
import * as boardApi from "@/lib/board-api";
import type { BoardData } from "@/lib/kanban";
import { initialData } from "@/test/fixtures";

vi.mock("@/lib/board-api", () => ({
  getBoard: vi.fn(),
  renameColumn: vi.fn(),
  createCard: vi.fn(),
  updateCard: vi.fn(),
  deleteCard: vi.fn(),
  moveBoardCard: vi.fn(),
  getChatMessages: vi.fn().mockResolvedValue([]),
  chatWithBoard: vi.fn(),
}));

const cloneInitialBoard = (): BoardData => ({
  columns: initialData.columns.map((column) => ({
    ...column,
    cardIds: [...column.cardIds],
  })),
  cards: Object.fromEntries(
    Object.entries(initialData.cards).map(([id, card]) => [id, { ...card }])
  ),
});

describe("KanbanBoard", () => {
  beforeEach(() => {
    const board = cloneInitialBoard();
    vi.mocked(boardApi.getBoard).mockReset().mockResolvedValue(board);
    vi.mocked(boardApi.renameColumn)
      .mockReset()
      .mockImplementation(async (columnId, title) => {
        const column = board.columns.find((item) => item.id === columnId);
        if (!column) {
          throw new Error("Missing test column");
        }
        return { ...column, title };
      });
    vi.mocked(boardApi.createCard)
      .mockReset()
      .mockResolvedValue({ id: "card-created", title: "New card", details: "Notes" });
    vi.mocked(boardApi.updateCard)
      .mockReset()
      .mockImplementation(async (cardId, title, details) => ({
        id: cardId,
        title,
        details,
      }));
    vi.mocked(boardApi.deleteCard).mockReset().mockResolvedValue();
    vi.mocked(boardApi.moveBoardCard)
      .mockReset()
      .mockImplementation(async (cardId, columnId) => {
        const movedBoard = cloneInitialBoard();
        movedBoard.columns = movedBoard.columns.map((column) => ({
          ...column,
          cardIds: column.cardIds.filter((id) => id !== cardId),
        }));
        const destination = movedBoard.columns.find(
          (column) => column.id === columnId
        );
        if (!destination) {
          throw new Error("Missing test destination");
        }
        destination.cardIds.push(cardId);
        return movedBoard;
      });
  });

  it("renders the board returned by the API instead of local demo data", async () => {
    const persistedBoard = cloneInitialBoard();
    persistedBoard.columns[0].title = "Persisted queue";
    vi.mocked(boardApi.getBoard).mockResolvedValueOnce(persistedBoard);

    render(<KanbanBoard />);

    expect(await screen.findByDisplayValue("Persisted queue")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Backlog")).not.toBeInTheDocument();
    expect(boardApi.getBoard).toHaveBeenCalledOnce();
  });

  it("places chat below the header and refreshes columns after an AI update", async () => {
    const user = userEvent.setup();
    const updatedBoard = cloneInitialBoard();
    updatedBoard.cards["card-ai"] = {
      id: "card-ai",
      title: "AI-created card",
      details: "Added through chat",
    };
    updatedBoard.columns[0].cardIds.push("card-ai");
    vi.mocked(boardApi.chatWithBoard).mockResolvedValueOnce({
      response: "I added the card.",
      board: updatedBoard,
    });

    render(<KanbanBoard onSignOut={vi.fn()} />);

    const column = await screen.findByTestId("column-col-backlog");
    expect(screen.queryByText("Focus")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    const [header] = screen.getAllByRole("banner");
    const chat = screen.getByRole("complementary", { name: "AI board chat" });
    expect(
      header.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      chat.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    await user.type(
      within(chat).getByLabelText("Ask the board assistant"),
      "Add a card"
    );
    await user.click(within(chat).getByRole("button", { name: "Send" }));

    expect(await screen.findByText("AI-created card")).toBeInTheDocument();
    expect(await within(chat).findByText("I added the card.")).toBeInTheDocument();
  });

  it("locks board edits while the AI chat is responding", async () => {
    const user = userEvent.setup();
    let finishChat: (value: boardApi.ChatResponse) => void = () => {};
    vi.mocked(boardApi.chatWithBoard).mockReturnValueOnce(
      new Promise((resolve) => {
        finishChat = resolve;
      })
    );

    render(<KanbanBoard onSignOut={vi.fn()} />);

    const column = await screen.findByTestId("column-col-backlog");
    const chat = screen.getByRole("complementary", { name: "AI board chat" });
    await user.type(
      within(chat).getByLabelText("Ask the board assistant"),
      "Add a card"
    );
    await user.click(within(chat).getByRole("button", { name: "Send" }));

    expect(within(column).getByLabelText("Column title")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeDisabled();

    finishChat({ response: "Done.", board: cloneInitialBoard() });

    expect(await within(chat).findByText("Done.")).toBeInTheDocument();
    expect(within(column).getByLabelText("Column title")).toBeEnabled();
  });

  it("saves a column rename through the API", async () => {
    const user = userEvent.setup();
    render(<KanbanBoard />);
    const column = await screen.findByTestId("column-col-backlog");
    const input = within(column).getByLabelText("Column title");

    await user.clear(input);
    await user.type(input, "New Name");
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(boardApi.renameColumn).toHaveBeenCalledWith(
        "col-backlog",
        "New Name"
      );
      expect(input).toHaveValue("New Name");
    });
  });

  it("creates and deletes cards through the API", async () => {
    const user = userEvent.setup();
    render(<KanbanBoard />);
    const column = await screen.findByTestId("column-col-backlog");
    await user.click(within(column).getByRole("button", { name: /add a card/i }));
    await user.type(within(column).getByPlaceholderText("Card title"), "New card");
    await user.type(within(column).getByPlaceholderText("Details"), "Notes");
    await user.click(within(column).getByRole("button", { name: /add card/i }));

    expect(await within(column).findByText("New card")).toBeInTheDocument();
    expect(boardApi.createCard).toHaveBeenCalledWith(
      "col-backlog",
      "New card",
      "Notes"
    );

    await user.click(
      within(column).getByRole("button", { name: "Delete New card" })
    );
    await waitFor(() => {
      expect(boardApi.deleteCard).toHaveBeenCalledWith("card-created");
      expect(within(column).queryByText("New card")).not.toBeInTheDocument();
    });
  });

  it("updates card title and details through the API", async () => {
    const user = userEvent.setup();
    render(<KanbanBoard />);
    const column = await screen.findByTestId("column-col-backlog");
    const card = within(column).getByTestId("card-card-1");

    await user.click(
      within(card).getByRole("button", { name: "Edit Align roadmap themes" })
    );
    await user.clear(within(card).getByLabelText("Edit card title"));
    await user.type(within(card).getByLabelText("Edit card title"), "Updated roadmap");
    await user.clear(within(card).getByLabelText("Edit card details"));
    await user.type(within(card).getByLabelText("Edit card details"), "Updated notes");
    await user.click(within(card).getByRole("button", { name: "Save changes" }));

    expect(await within(card).findByText("Updated roadmap")).toBeInTheDocument();
    expect(within(card).getByText("Updated notes")).toBeInTheDocument();
    expect(boardApi.updateCard).toHaveBeenCalledWith(
      "card-1",
      "Updated roadmap",
      "Updated notes"
    );
  });

  it("shows a loading error and retries the board request", async () => {
    const user = userEvent.setup();
    vi.mocked(boardApi.getBoard)
      .mockReset()
      .mockRejectedValueOnce(new Error("Backend unavailable"))
      .mockResolvedValueOnce(cloneInitialBoard());

    render(<KanbanBoard />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Backend unavailable"
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("column-col-backlog")).toBeInTheDocument();
    expect(boardApi.getBoard).toHaveBeenCalledTimes(2);
  });

  it("keeps a new card unsaved and reports API failures", async () => {
    const user = userEvent.setup();
    vi.mocked(boardApi.createCard).mockRejectedValueOnce(
      new Error("Database unavailable")
    );
    render(<KanbanBoard />);
    const column = await screen.findByTestId("column-col-backlog");
    await user.click(within(column).getByRole("button", { name: /add a card/i }));
    await user.type(
      within(column).getByPlaceholderText("Card title"),
      "Not persisted"
    );
    await user.click(within(column).getByRole("button", { name: /add card/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Database unavailable"
    );
    expect(within(column).queryByText("Not persisted")).not.toBeInTheDocument();
    expect(within(column).getByPlaceholderText("Card title")).toHaveValue(
      "Not persisted"
    );
  });
});

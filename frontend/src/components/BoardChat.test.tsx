import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BoardChat } from "@/components/BoardChat";
import * as api from "@/lib/api";
import { makeBoard } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const renderChat = (props: Partial<Parameters<typeof BoardChat>[0]> = {}) => {
  const handlers = {
    onClose: vi.fn(),
    onBoardUpdate: vi.fn(),
    onSendingChange: vi.fn(),
  };
  render(<BoardChat boardId="board-1" isBoardBusy={false} {...handlers} {...props} />);
  return handlers;
};

describe("BoardChat", () => {
  it("loads this board's stored conversation", async () => {
    vi.mocked(api.getChatMessages).mockResolvedValue([
      { role: "user", content: "Earlier question" },
      { role: "assistant", content: "Earlier answer" },
    ]);
    renderChat();
    expect(await screen.findByText("Earlier answer")).toBeInTheDocument();
    expect(api.getChatMessages).toHaveBeenCalledWith("board-1");
  });

  it("sends a question, shows progress, and passes the updated board up", async () => {
    vi.mocked(api.getChatMessages).mockResolvedValue([]);
    let resolve: (value: api.ChatResponse) => void = () => {};
    vi.mocked(api.chatWithBoard).mockReturnValue(new Promise((r) => (resolve = r)));
    const handlers = renderChat();

    await userEvent.type(screen.getByLabelText("Ask the board assistant"), "  Move card 1  {Enter}");
    expect(api.chatWithBoard).toHaveBeenCalledWith("board-1", "Move card 1");
    expect(screen.getByText("Move card 1")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Thinking...");
    expect(handlers.onSendingChange).toHaveBeenLastCalledWith(true);

    const board = makeBoard();
    await act(async () => resolve({ response: "Moved it.", board }));
    expect(screen.getByText("Moved it.")).toBeInTheDocument();
    expect(handlers.onBoardUpdate).toHaveBeenCalledWith(board);
    expect(handlers.onSendingChange).toHaveBeenLastCalledWith(false);
  });

  it("sends a suggested prompt with one click", async () => {
    vi.mocked(api.getChatMessages).mockResolvedValue([]);
    vi.mocked(api.chatWithBoard).mockResolvedValue({ response: "Two cards.", board: makeBoard() });
    renderChat();
    await userEvent.click(screen.getByRole("button", { name: "Which cards are overdue?" }));
    expect(api.chatWithBoard).toHaveBeenCalledWith("board-1", "Which cards are overdue?");
    expect(await screen.findByText("Two cards.")).toBeInTheDocument();
  });

  it("shows errors from the AI endpoint", async () => {
    vi.mocked(api.getChatMessages).mockResolvedValue([]);
    vi.mocked(api.chatWithBoard).mockRejectedValue(new Error("Anthropic request failed"));
    const handlers = renderChat();
    await userEvent.type(screen.getByLabelText("Ask the board assistant"), "Hi{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Anthropic request failed");
    expect(handlers.onBoardUpdate).not.toHaveBeenCalled();
  });

  it("does not send while the board is saving", async () => {
    vi.mocked(api.getChatMessages).mockResolvedValue([]);
    renderChat({ isBoardBusy: true });
    await userEvent.type(screen.getByLabelText("Ask the board assistant"), "Hi{Enter}");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(api.chatWithBoard).not.toHaveBeenCalled();
  });

  it("closes from the header button", async () => {
    vi.mocked(api.getChatMessages).mockResolvedValue([]);
    const handlers = renderChat();
    await userEvent.click(screen.getByRole("button", { name: "Close board assistant" }));
    expect(handlers.onClose).toHaveBeenCalled();
  });
});

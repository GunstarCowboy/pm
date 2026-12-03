import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BoardChat } from "@/components/BoardChat";
import * as boardApi from "@/lib/board-api";
import { initialData } from "@/test/fixtures";

vi.mock("@/lib/board-api", () => ({
  chatWithBoard: vi.fn(),
  getChatMessages: vi.fn(),
}));

describe("BoardChat", () => {
  beforeEach(() => {
    vi.mocked(boardApi.chatWithBoard).mockReset();
    vi.mocked(boardApi.getChatMessages).mockReset();
    vi.mocked(boardApi.getChatMessages).mockResolvedValue([]);
  });

  it("shows an empty state and sends a question", async () => {
    const user = userEvent.setup();
    const onBoardUpdate = vi.fn();
    const onSendingChange = vi.fn();
    vi.mocked(boardApi.chatWithBoard).mockResolvedValue({
      response: "The board is ready.",
      board: initialData,
    });

    render(
      <BoardChat
        onBoardUpdate={onBoardUpdate}
        onSendingChange={onSendingChange}
        isBoardBusy={false}
      />
    );

    expect(
      screen.getByText("Ask about the board or request card changes.")
    ).toBeInTheDocument();
    await user.type(
      screen.getByLabelText("Ask the board assistant"),
      "Summarize the board"
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Summarize the board")).toBeInTheDocument();
    expect(await screen.findByText("The board is ready.")).toBeInTheDocument();
    expect(boardApi.chatWithBoard).toHaveBeenCalledWith("Summarize the board");
    expect(onBoardUpdate).toHaveBeenCalledWith(initialData);
    expect(onSendingChange.mock.calls).toEqual([[true], [false]]);
  });

  it("shows the stored conversation on load", async () => {
    vi.mocked(boardApi.getChatMessages).mockResolvedValue([
      { role: "user", content: "Earlier question" },
      { role: "assistant", content: "Earlier answer" },
    ]);

    render(
      <BoardChat
        onBoardUpdate={vi.fn()}
        onSendingChange={vi.fn()}
        isBoardBusy={false}
      />
    );

    expect(await screen.findByText("Earlier question")).toBeInTheDocument();
    expect(screen.getByText("Earlier answer")).toBeInTheDocument();
  });

  it("disables sending while the board is saving", async () => {
    const user = userEvent.setup();
    render(
      <BoardChat
        onBoardUpdate={vi.fn()}
        onSendingChange={vi.fn()}
        isBoardBusy
      />
    );

    await user.type(
      screen.getByLabelText("Ask the board assistant"),
      "Create a card"
    );

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("shows an error and keeps the submitted question visible", async () => {
    const user = userEvent.setup();
    vi.mocked(boardApi.chatWithBoard).mockRejectedValue(
      new Error("AI unavailable")
    );

    render(
      <BoardChat
        onBoardUpdate={vi.fn()}
        onSendingChange={vi.fn()}
        isBoardBusy={false}
      />
    );

    await user.type(
      screen.getByLabelText("Ask the board assistant"),
      "Create a card"
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("AI unavailable");
    expect(screen.getByText("Create a card")).toBeInTheDocument();
  });
});

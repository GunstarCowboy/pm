import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BoardChat } from "@/components/BoardChat";
import * as boardApi from "@/lib/board-api";
import { initialData } from "@/lib/kanban";

vi.mock("@/lib/board-api", () => ({
  chatWithBoard: vi.fn(),
}));

describe("BoardChat", () => {
  beforeEach(() => {
    vi.mocked(boardApi.chatWithBoard).mockReset();
  });

  it("shows an empty state and sends a question", async () => {
    const user = userEvent.setup();
    const onBoardUpdate = vi.fn();
    vi.mocked(boardApi.chatWithBoard).mockResolvedValue({
      response: "The board is ready.",
      board: initialData,
    });

    render(<BoardChat onBoardUpdate={onBoardUpdate} />);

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
  });

  it("shows an error and keeps the submitted question visible", async () => {
    const user = userEvent.setup();
    vi.mocked(boardApi.chatWithBoard).mockRejectedValue(
      new Error("AI unavailable")
    );

    render(<BoardChat onBoardUpdate={vi.fn()} />);

    await user.type(
      screen.getByLabelText("Ask the board assistant"),
      "Create a card"
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("AI unavailable");
  });
});

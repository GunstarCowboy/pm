import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthGate } from "@/components/AuthGate";
import * as boardApi from "@/lib/board-api";
import { initialData } from "@/test/fixtures";

vi.mock("@/lib/board-api", () => ({
  getBoard: vi.fn(),
  renameColumn: vi.fn(),
  createCard: vi.fn(),
  updateCard: vi.fn(),
  deleteCard: vi.fn(),
  moveBoardCard: vi.fn(),
  getChatMessages: vi.fn().mockResolvedValue([]),
}));

describe("AuthGate", () => {
  beforeEach(() => {
    vi.mocked(boardApi.getBoard).mockReset().mockResolvedValue({
      columns: initialData.columns,
      cards: initialData.cards,
    });
  });

  it("does not render the board before sign-in", () => {
    render(<AuthGate />);

    expect(screen.getByLabelText("Username")).toBeInTheDocument();
    expect(screen.queryByTestId("column-col-backlog")).not.toBeInTheDocument();
  });

  it("rejects incorrect credentials", async () => {
    render(<AuthGate />);
    await userEvent.type(screen.getByLabelText("Username"), "user");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Incorrect username or password."
    );
    expect(screen.queryByTestId("column-col-backlog")).not.toBeInTheDocument();
  });

  it("shows the board with valid credentials and signs out", async () => {
    render(<AuthGate />);
    await userEvent.type(screen.getByLabelText("Username"), "user");
    await userEvent.type(screen.getByLabelText("Password"), "password");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findAllByTestId(/column-/i)).toHaveLength(5);
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(screen.getByLabelText("Username")).toBeInTheDocument();
    expect(screen.queryByTestId("column-col-backlog")).not.toBeInTheDocument();
  });
});

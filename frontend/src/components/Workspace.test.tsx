import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Workspace } from "@/components/Workspace";
import * as api from "@/lib/api";
import { alice, makeBoard, makeSummary, me } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const summaries = [
  makeSummary({ id: "board-1", title: "Project Board" }),
  makeSummary({ id: "board-2", title: "Launch", card_count: 0, done_count: 0 }),
  makeSummary({ id: "board-3", title: "Alice's Board", role: "viewer", owner: alice }),
];

const renderWorkspace = (props: Partial<Parameters<typeof Workspace>[0]> = {}) =>
  render(<Workspace user={me} onUserChange={vi.fn()} onSignOut={vi.fn()} {...props} />);

describe("Workspace", () => {
  beforeEach(() => {
    vi.mocked(api.listBoards).mockResolvedValue(summaries);
    vi.mocked(api.getBoard).mockImplementation(async (boardId: string) =>
      makeBoard({ id: boardId, title: summaries.find((b) => b.id === boardId)!.title })
    );
  });

  it("groups owned and shared boards and opens the first board", async () => {
    renderWorkspace();
    const nav = await screen.findByRole("navigation", { name: "Boards" });
    const mine = within(nav).getByRole("heading", { name: "My boards" }).parentElement!;
    const shared = within(nav).getByRole("heading", { name: "Shared with me" }).parentElement!;
    expect(within(mine).getAllByRole("button").map((b) => b.textContent)).toEqual([
      expect.stringContaining("Project Board"),
      expect.stringContaining("Launch"),
    ]);
    expect(within(shared).getByRole("button")).toHaveTextContent("Alice Anders · viewer");
    expect(await screen.findByLabelText("Board title")).toHaveValue("Project Board");
    expect(api.getBoard).toHaveBeenCalledWith("board-1");
  });

  it("switches boards and remembers the choice", async () => {
    const { unmount } = renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: /Launch/ }));
    expect(await screen.findByLabelText("Board title")).toHaveValue("Launch");
    expect(screen.getByRole("button", { name: /Launch/ })).toHaveAttribute("aria-current", "page");
    unmount();

    renderWorkspace();
    expect(await screen.findByLabelText("Board title")).toHaveValue("Launch");
  });

  it("creates a board and opens it", async () => {
    vi.mocked(api.createBoard).mockResolvedValue(makeBoard({ id: "board-9", title: "Roadmap" }));
    renderWorkspace();
    await screen.findByLabelText("Board title");

    await userEvent.click(screen.getByRole("button", { name: "New board" }));
    const dialog = screen.getByRole("dialog", { name: "New board" });
    await userEvent.type(within(dialog).getByLabelText("Board name"), "Roadmap");
    await userEvent.type(within(dialog).getByLabelText("Description"), "Next year");
    vi.mocked(api.listBoards).mockResolvedValue([
      makeSummary({ id: "board-9", title: "Roadmap" }),
      ...summaries,
    ]);
    vi.mocked(api.getBoard).mockResolvedValue(makeBoard({ id: "board-9", title: "Roadmap" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Create board" }));

    expect(api.createBoard).toHaveBeenCalledWith("Roadmap", "Next year");
    expect(await screen.findByLabelText("Board title")).toHaveValue("Roadmap");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens My work and jumps from a card to its board with the card open", async () => {
    vi.mocked(api.listMyCards).mockResolvedValue([
      {
        card: makeBoard().cards["card-3"],
        board_id: "board-2",
        board_title: "Launch",
        column_id: "col-progress",
        column_title: "In Progress",
      },
    ]);
    vi.mocked(api.listComments).mockResolvedValue([]);
    renderWorkspace();
    await screen.findByLabelText("Board title");

    await userEvent.click(screen.getByRole("button", { name: "My work" }));
    expect(screen.getByRole("button", { name: "My work" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: /Project Board/ })).not.toHaveAttribute("aria-current");
    await userEvent.click(await screen.findByRole("button", { name: /Design card layout/ }));

    expect(await screen.findByRole("dialog", { name: "Card: Design card layout" })).toBeInTheDocument();
    expect(screen.getByLabelText("Board title")).toHaveValue("Launch");
    expect(api.getBoard).toHaveBeenLastCalledWith("board-2");
  });

  it("shows an empty state when the user has no boards", async () => {
    vi.mocked(api.listBoards).mockResolvedValue([]);
    renderWorkspace();
    expect(await screen.findByRole("heading", { name: "No boards yet" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create a board" }));
    expect(screen.getByRole("dialog", { name: "New board" })).toBeInTheDocument();
  });

  it("shows an error when boards cannot load", async () => {
    vi.mocked(api.listBoards).mockRejectedValue(new Error("Server down"));
    renderWorkspace();
    expect(await screen.findByRole("alert")).toHaveTextContent("Server down");
  });

  it("updates the display name and password from account settings", async () => {
    const onUserChange = vi.fn();
    vi.mocked(api.updateProfile).mockResolvedValue({ ...me, display_name: "Renamed" });
    renderWorkspace({ onUserChange });

    await userEvent.click(await screen.findByRole("button", { name: "Account settings" }));
    const dialog = screen.getByRole("dialog", { name: "Account settings" });
    const name = within(dialog).getByLabelText("Display name");
    await userEvent.clear(name);
    await userEvent.type(name, "Renamed");
    await userEvent.type(within(dialog).getByLabelText("Current password"), "password");
    await userEvent.type(within(dialog).getByLabelText("New password"), "new-password");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(api.updateProfile).toHaveBeenCalledWith({
      display_name: "Renamed",
      current_password: "password",
      new_password: "new-password",
    });
    expect(onUserChange).toHaveBeenCalledWith({ ...me, display_name: "Renamed" });
  });

  it("shows profile errors and keeps the dialog open", async () => {
    vi.mocked(api.updateProfile).mockRejectedValue(new Error("Current password is incorrect."));
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "Account settings" }));
    const dialog = screen.getByRole("dialog", { name: "Account settings" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Current password is incorrect.");
    expect(api.updateProfile).toHaveBeenCalledWith({ display_name: "Demo User" });
  });

  it("closes dialogs with Escape", async () => {
    renderWorkspace();
    await userEvent.click(await screen.findByRole("button", { name: "New board" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

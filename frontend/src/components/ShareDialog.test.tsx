import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ShareDialog } from "@/components/ShareDialog";
import * as api from "@/lib/api";
import type { BoardData, Member } from "@/lib/kanban";
import { alice, makeBoard, me, members } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const renderShare = (board: BoardData = makeBoard(), user = me) => {
  const handlers = { onClose: vi.fn(), onMembersChange: vi.fn(), onBoardsChanged: vi.fn() };
  render(<ShareDialog board={board} user={user} {...handlers} />);
  return handlers;
};

const bob: Member = { id: "user-3", username: "bob", display_name: "Bob Brown", role: "viewer" };

describe("ShareDialog", () => {
  it("lists members with their roles", () => {
    renderShare();
    const dialog = screen.getByRole("dialog", { name: "Share board" });
    expect(within(dialog).getByText("(you)")).toBeInTheDocument();
    expect(within(dialog).getByText("owner")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Role for Alice Anders")).toHaveValue("editor");
  });

  it("suggests matching users and invites one", async () => {
    vi.mocked(api.searchUsers).mockResolvedValue([alice, bob]);
    vi.mocked(api.addMember).mockResolvedValue([...members, bob]);
    const handlers = renderShare();

    await userEvent.type(screen.getByLabelText("Invite by username"), "bo");
    const options = await screen.findByRole("listbox", { name: "Matching users" });
    // Existing members are not suggested.
    expect(within(options).queryByText("Alice Anders")).not.toBeInTheDocument();
    await userEvent.click(within(options).getByText("Bob Brown"));
    expect(screen.getByLabelText("Invite by username")).toHaveValue("bob");

    await userEvent.selectOptions(screen.getByLabelText("Role for new member"), "viewer");
    await userEvent.click(screen.getByRole("button", { name: "Invite" }));

    expect(api.addMember).toHaveBeenCalledWith("board-1", "bob", "viewer");
    await waitFor(() => expect(handlers.onMembersChange).toHaveBeenCalledWith([...members, bob]));
    expect(handlers.onBoardsChanged).toHaveBeenCalled();
    expect(screen.getByLabelText("Invite by username")).toHaveValue("");
  });

  it("shows invite errors", async () => {
    vi.mocked(api.searchUsers).mockResolvedValue([]);
    vi.mocked(api.addMember).mockRejectedValue(new Error("No user with that username."));
    renderShare();
    await userEvent.type(screen.getByLabelText("Invite by username"), "ghost");
    await userEvent.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No user with that username.");
  });

  it("changes a member's role and removes a member", async () => {
    const demoted = [members[0], { ...members[1], role: "viewer" as const }];
    vi.mocked(api.updateMember).mockResolvedValue(demoted);
    vi.mocked(api.removeMember).mockResolvedValue(undefined);
    const handlers = renderShare();

    await userEvent.selectOptions(screen.getByLabelText("Role for Alice Anders"), "viewer");
    expect(api.updateMember).toHaveBeenCalledWith("board-1", "user-2", "viewer");
    await waitFor(() => expect(handlers.onMembersChange).toHaveBeenCalledWith(demoted));

    await userEvent.click(screen.getByRole("button", { name: "Remove Alice Anders" }));
    expect(api.removeMember).toHaveBeenCalledWith("board-1", "user-2");
    await waitFor(() => expect(handlers.onMembersChange).toHaveBeenLastCalledWith([members[0]]));
  });

  it("lets the owner delete the board after confirming", async () => {
    vi.mocked(api.deleteBoard).mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const handlers = renderShare();

    await userEvent.click(screen.getByRole("button", { name: "Delete board" }));
    expect(api.deleteBoard).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Delete board" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(api.deleteBoard).toHaveBeenCalledWith("board-1");
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalled());
    expect(handlers.onBoardsChanged).toHaveBeenCalled();
  });

  it("lets a non-owner view members and leave", async () => {
    vi.mocked(api.removeMember).mockResolvedValue(undefined);
    const handlers = renderShare(makeBoard({ role: "editor" }), alice);

    expect(screen.queryByLabelText("Invite by username")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete board" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Leave board" }));
    expect(api.removeMember).toHaveBeenCalledWith("board-1", "user-2");
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalled());
    expect(handlers.onBoardsChanged).toHaveBeenCalled();
  });
});

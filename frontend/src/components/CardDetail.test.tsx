import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CardDetail } from "@/components/CardDetail";
import * as api from "@/lib/api";
import type { BoardData, Comment } from "@/lib/kanban";
import { alice, makeBoard, me } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const comment = (id: string, author = me, body = `Comment ${id}`): Comment => ({
  id,
  card_id: "card-1",
  author,
  body,
  created_at: new Date().toISOString(),
});

const renderDetail = (board: BoardData = makeBoard()) => {
  const handlers = {
    onClose: vi.fn(),
    onUpdate: vi.fn().mockResolvedValue(true),
    onMove: vi.fn().mockResolvedValue(true),
    onDelete: vi.fn().mockResolvedValue(true),
    onCommentCountChange: vi.fn(),
  };
  render(
    <CardDetail board={board} card={board.cards["card-1"]} user={me} isBusy={false} {...handlers} />
  );
  return handlers;
};

describe("CardDetail", () => {
  it("shows the card's current attributes", async () => {
    vi.mocked(api.listComments).mockResolvedValue([]);
    renderDetail();
    expect(screen.getByLabelText("Card title")).toHaveValue("Align roadmap themes");
    expect(screen.getByLabelText("Card details")).toHaveValue("Draft quarterly themes.");
    expect(screen.getByLabelText("Status")).toHaveValue("col-backlog");
    expect(screen.getByLabelText("Priority")).toHaveValue("high");
    expect(screen.getByLabelText("Assignee")).toHaveValue("user-2");
    expect(screen.getByText("strategy")).toBeInTheDocument();
    expect(await screen.findByText("Comments")).toBeInTheDocument();
  });

  it("shows when the card entered review and done", async () => {
    vi.mocked(api.listComments).mockResolvedValue([]);
    const board = makeBoard();
    board.cards["card-1"].review_at = "2026-12-02T09:00:00Z";
    board.cards["card-1"].done_at = "2026-12-03T15:30:00Z";
    renderDetail(board);
    const stamps = screen.getByText(/In review/);
    expect(stamps).toHaveTextContent(`In review ${new Date("2026-12-02T09:00:00Z").toLocaleString()}`);
    expect(stamps).toHaveTextContent(`Done ${new Date("2026-12-03T15:30:00Z").toLocaleString()}`);
    expect(await screen.findByText("Comments")).toBeInTheDocument();
  });

  it("saves the title on Enter and ignores blank titles", async () => {
    vi.mocked(api.listComments).mockResolvedValue([]);
    const handlers = renderDetail();
    const title = screen.getByLabelText("Card title");
    await userEvent.clear(title);
    await userEvent.type(title, "{Enter}");
    expect(handlers.onUpdate).not.toHaveBeenCalled();
    expect(title).toHaveValue("Align roadmap themes");

    await userEvent.clear(title);
    await userEvent.type(title, "New title{Enter}");
    expect(handlers.onUpdate).toHaveBeenCalledWith({ title: "New title" });
  });

  it("clears optional fields and removes labels", async () => {
    vi.mocked(api.listComments).mockResolvedValue([]);
    const handlers = renderDetail();
    await userEvent.selectOptions(screen.getByLabelText("Priority"), "");
    expect(handlers.onUpdate).toHaveBeenLastCalledWith({ priority: null });
    await userEvent.selectOptions(screen.getByLabelText("Assignee"), "");
    expect(handlers.onUpdate).toHaveBeenLastCalledWith({ assignee_id: null });
    await userEvent.click(screen.getByRole("button", { name: "Remove label strategy" }));
    expect(handlers.onUpdate).toHaveBeenLastCalledWith({ labels: [] });
  });

  it("loads, posts, and deletes comments", async () => {
    vi.mocked(api.listComments).mockResolvedValue([comment("c1"), comment("c2", alice, "From Alice")]);
    vi.mocked(api.addComment).mockResolvedValue(comment("c3", me, "Looks good"));
    vi.mocked(api.deleteComment).mockResolvedValue(undefined);
    const handlers = renderDetail();

    const section = await screen.findByRole("region", { name: "Comments" });
    expect(await within(section).findByText("From Alice")).toBeInTheDocument();
    // As board owner, every comment can be deleted.
    expect(within(section).getAllByRole("button", { name: "Delete comment" })).toHaveLength(2);

    await userEvent.type(within(section).getByLabelText("Write a comment"), "Looks good");
    await userEvent.click(within(section).getByRole("button", { name: "Post comment" }));
    expect(api.addComment).toHaveBeenCalledWith("board-1", "card-1", "Looks good");
    expect(await within(section).findByText("Looks good")).toBeInTheDocument();
    expect(handlers.onCommentCountChange).toHaveBeenLastCalledWith(3);

    await userEvent.click(within(section).getAllByRole("button", { name: "Delete comment" })[0]);
    expect(api.deleteComment).toHaveBeenCalledWith("board-1", "card-1", "c1");
    await waitFor(() => expect(handlers.onCommentCountChange).toHaveBeenLastCalledWith(2));
    expect(within(section).queryByText("Comment c1")).not.toBeInTheDocument();
  });

  it("only offers to delete your own comments when not the owner", async () => {
    vi.mocked(api.listComments).mockResolvedValue([comment("c1"), comment("c2", alice)]);
    renderDetail(makeBoard({ role: "editor" }));
    const section = await screen.findByRole("region", { name: "Comments" });
    await within(section).findByText("Comment c2");
    expect(within(section).getAllByRole("button", { name: "Delete comment" })).toHaveLength(1);
  });

  it("shows comment errors", async () => {
    vi.mocked(api.listComments).mockRejectedValue(new Error("Card not found."));
    renderDetail();
    expect(await screen.findByRole("alert")).toHaveTextContent("Card not found.");
  });
});

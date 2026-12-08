import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NotificationBell } from "@/components/NotificationBell";
import * as api from "@/lib/api";
import type { AppNotification } from "@/lib/kanban";
import { alice } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const note = (id: number, message: string, overrides: Partial<AppNotification> = {}): AppNotification => ({
  id,
  actor: alice,
  board_id: "board-1",
  card_id: "card-1",
  message,
  created_at: new Date().toISOString(),
  read: false,
  ...overrides,
});

describe("NotificationBell", () => {
  it("shows the unread count and marks everything read when opened", async () => {
    const items = [note(2, "assigned you “Ship it” on Launch"), note(1, "shared “Launch” with you", { read: true })];
    vi.mocked(api.listNotifications).mockResolvedValue({ unread: 1, items });
    render(<NotificationBell onOpen={vi.fn()} />);

    const bell = await screen.findByRole("button", { name: "Notifications (1 unread)" });
    await userEvent.click(bell);

    const panel = screen.getByRole("dialog", { name: "Notifications" });
    expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
    expect(within(panel).getByText("assigned you “Ship it” on Launch")).toBeInTheDocument();
    expect(within(panel).getAllByText("Alice Anders")).toHaveLength(2);
    expect(within(panel).getAllByLabelText("Unread")).toHaveLength(1);
    expect(api.markNotificationsRead).toHaveBeenCalledWith();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  it("does not mark read when nothing is unread", async () => {
    render(<NotificationBell onOpen={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(await screen.findByText("You're all caught up.")).toBeInTheDocument();
    expect(api.markNotificationsRead).not.toHaveBeenCalled();
  });

  it("opens the related board and card and closes", async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({
      unread: 0,
      items: [note(3, "made you editor", { card_id: null, board_id: "board-7", read: true })],
    });
    const onOpen = vi.fn();
    render(<NotificationBell onOpen={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: "Notifications" }));
    await userEvent.click(await screen.findByRole("button", { name: /made you editor/ }));
    expect(onOpen).toHaveBeenCalledWith("board-7", null);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Escape and outside clicks, and reports load errors", async () => {
    render(
      <>
        <NotificationBell onOpen={vi.fn()} />
        <p>outside</p>
      </>
    );
    await userEvent.click(screen.getByRole("button", { name: "Notifications" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    vi.mocked(api.listNotifications).mockRejectedValue(new Error("Server down"));
    await userEvent.click(screen.getByRole("button", { name: "Notifications" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server down");
    await userEvent.click(screen.getByText("outside"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

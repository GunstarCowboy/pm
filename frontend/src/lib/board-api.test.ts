import {
  chatWithBoard,
  createCard,
  deleteCard,
  getBoard,
  moveBoardCard,
  renameColumn,
  updateCard,
} from "@/lib/board-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(
    status === 204 ? null : JSON.stringify(body),
    { status, headers: { "Content-Type": "application/json" } }
  );

const fetchMock = vi.fn<typeof fetch>();

describe("board API client", () => {
  beforeEach(() => {
    fetchMock.mockReset().mockImplementation(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the board from the persisted API", async () => {
    const board = {
      columns: [{ id: "col-backlog", title: "Backlog", cardIds: [] }],
      cards: {},
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(board));

    await expect(getBoard()).resolves.toEqual(board);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/users/user-1/board");
    expect(fetchMock.mock.calls[0][1]?.headers).toBeInstanceOf(Headers);
  });

  it("sends column rename and card create, edit, delete, and move requests", async () => {
    await renameColumn("col-backlog", "Queue");
    await createCard("col-backlog", "New card", "Notes");
    await updateCard("card-1", "Edited", "Updated notes");
    fetchMock.mockResolvedValueOnce(jsonResponse(undefined, 204));
    await deleteCard("card-1");
    await moveBoardCard("card-1", "col-review", 0);

    const calls = fetchMock.mock.calls.map(([url, options]) => [
      url,
      options?.method,
      options?.body,
      new Headers(options?.headers).get("Content-Type"),
    ]);

    expect(calls).toEqual([
      [
        "/api/users/user-1/board/columns/col-backlog",
        "PATCH",
        JSON.stringify({ title: "Queue" }),
        "application/json",
      ],
      [
        "/api/users/user-1/board/columns/col-backlog/cards",
        "POST",
        JSON.stringify({ title: "New card", details: "Notes" }),
        "application/json",
      ],
      [
        "/api/users/user-1/board/cards/card-1",
        "PATCH",
        JSON.stringify({ title: "Edited", details: "Updated notes" }),
        "application/json",
      ],
      [
        "/api/users/user-1/board/cards/card-1",
        "DELETE",
        undefined,
        null,
      ],
      [
        "/api/users/user-1/board/cards/card-1/move",
        "PATCH",
        JSON.stringify({ column_id: "col-review", position: 0 }),
        "application/json",
      ],
    ]);
  });

  it("surfaces API errors instead of treating failed writes as successful", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: "Database unavailable" }, 503)
    );

    await expect(
      createCard("col-backlog", "New card", "")
    ).rejects.toThrow("Database unavailable");
  });

  it("uses a short message when the error detail is not text", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: [{ msg: "Field required" }] }, 422)
    );

    await expect(createCard("col-backlog", "New card", "")).rejects.toThrow(
      "Request failed (422). Please try again."
    );
  });

  it("submits a chat question and returns the assistant response and board", async () => {
    const board = {
      columns: [{ id: "col-backlog", title: "Queue", cardIds: [] }],
      cards: {},
    };
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ response: "The board is unchanged.", board })
    );

    await expect(chatWithBoard("Summarize the board")).resolves.toEqual({
      response: "The board is unchanged.",
      board,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/users/user-1/board/chat",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ question: "Summarize the board" }),
      })
    );
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "@/lib/api";

const fetchMock = vi.fn();

const respond = (status: number, body?: unknown) =>
  fetchMock.mockResolvedValueOnce(
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })
  );

describe("api client", () => {
  vi.stubGlobal("fetch", fetchMock);

  afterEach(() => {
    fetchMock.mockReset();
  });

  it("sends credentials and JSON bodies to the right endpoints", async () => {
    respond(200, { id: "user-1" });
    await api.login("user", "password");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/auth/login");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ username: "user", password: "password" });
  });

  it("encodes path segments and query strings", async () => {
    respond(200, []);
    await api.searchUsers("a b&c");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/users?q=a%20b%26c");

    respond(200, {});
    await api.updateCard("board/1", "card 1", { priority: null });
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/boards/board%2F1/cards/card%201");
    expect(JSON.parse(init.body)).toEqual({ priority: null });
  });

  it("does not send a body or content type for reads and deletes", async () => {
    respond(204);
    await api.deleteBoard("board-1");
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).has("Content-Type")).toBe(false);
  });

  it("maps register's empty display name to null", async () => {
    respond(201, {});
    await api.register("bob", "secret-pass", "");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).display_name).toBeNull();
  });

  it("raises ApiError with the server's detail", async () => {
    respond(409, { detail: "That username is taken." });
    const error = await api.register("bob", "secret-pass", "Bob").catch((cause) => cause);
    expect(error).toBeInstanceOf(api.ApiError);
    expect(error.status).toBe(409);
    expect(error.message).toBe("That username is taken.");
  });

  it("summarizes validation errors and unknown failures", async () => {
    respond(422, { detail: [{ msg: "Value error, Password must be at least 8 characters." }] });
    await expect(api.register("bob", "x", "")).rejects.toThrow(
      "Password must be at least 8 characters."
    );

    fetchMock.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    await expect(api.listBoards()).rejects.toThrow("Request failed (500). Please try again.");
  });

  it("describes non-Error causes with a fallback", () => {
    expect(api.errorMessage(new Error("boom"), "fallback")).toBe("boom");
    expect(api.errorMessage("weird", "fallback")).toBe("fallback");
  });
});

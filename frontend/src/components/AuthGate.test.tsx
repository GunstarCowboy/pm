import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AuthGate } from "@/components/AuthGate";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api";
import { me } from "@/test/fixtures";

vi.mock("@/lib/api", () => import("@/test/api-mock"));

const signedOut = () => vi.mocked(api.getMe).mockRejectedValue(new ApiError("Sign in required.", 401));

describe("AuthGate", () => {
  it("restores an existing session without asking to sign in", async () => {
    vi.mocked(api.getMe).mockResolvedValue(me);
    vi.mocked(api.listBoards).mockResolvedValue([]);
    render(<AuthGate />);
    expect(await screen.findByRole("heading", { name: "No boards yet" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("signs in with valid credentials", async () => {
    signedOut();
    vi.mocked(api.login).mockResolvedValue(me);
    vi.mocked(api.listBoards).mockResolvedValue([]);
    render(<AuthGate />);

    await userEvent.type(await screen.findByLabelText("Username"), "user");
    await userEvent.type(screen.getByLabelText("Password"), "password");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(api.login).toHaveBeenCalledWith("user", "password");
    expect(await screen.findByText("Demo User")).toBeInTheDocument();
  });

  it("shows the server's error for bad credentials", async () => {
    signedOut();
    vi.mocked(api.login).mockRejectedValue(new ApiError("Incorrect username or password.", 401));
    render(<AuthGate />);

    await userEvent.type(await screen.findByLabelText("Username"), "user");
    await userEvent.type(screen.getByLabelText("Password"), "nope");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect username or password.");
    expect(screen.getByLabelText("Username")).toBeInTheDocument();
  });

  it("registers a new account with a display name", async () => {
    signedOut();
    vi.mocked(api.register).mockResolvedValue({ ...me, display_name: "New Person" });
    vi.mocked(api.listBoards).mockResolvedValue([]);
    render(<AuthGate />);

    await userEvent.click(await screen.findByRole("tab", { name: "Register" }));
    await userEvent.type(screen.getByLabelText("Username"), "newbie");
    await userEvent.type(screen.getByLabelText(/Display name/), " New Person ");
    await userEvent.type(screen.getByLabelText("Password"), "secret-pass");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(api.register).toHaveBeenCalledWith("newbie", "secret-pass", "New Person");
    expect(await screen.findByText("New Person")).toBeInTheDocument();
  });

  it("reports an unreachable server instead of a sign-in prompt error", async () => {
    vi.mocked(api.getMe).mockRejectedValue(new TypeError("Failed to fetch"));
    render(<AuthGate />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to fetch");
  });

  it("signs out back to the sign-in form", async () => {
    vi.mocked(api.getMe).mockResolvedValue(me);
    vi.mocked(api.listBoards).mockResolvedValue([]);
    vi.mocked(api.logout).mockResolvedValue(undefined);
    render(<AuthGate />);

    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(api.logout).toHaveBeenCalled();
    expect(await screen.findByLabelText("Username")).toBeInTheDocument();
  });
});

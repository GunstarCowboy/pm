"use client";

import { useEffect, useState, type FormEvent } from "react";
import clsx from "clsx";
import { Workspace } from "@/components/Workspace";
import { BoardIcon, ErrorText } from "@/components/ui";
import { ApiError, errorMessage, getMe, login, logout, register } from "@/lib/api";
import type { User } from "@/lib/kanban";

type Mode = "signin" | "register";

export const AuthGate = () => {
  const [user, setUser] = useState<User | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);

  useEffect(() => {
    getMe()
      .then(setUser)
      .catch((cause) => {
        if (!(cause instanceof ApiError && cause.status === 401)) {
          setSessionError(errorMessage(cause, "Unable to reach the server."));
        }
      })
      .finally(() => setIsChecking(false));
  }, []);

  const handleSignOut = async () => {
    await logout().catch(() => undefined);
    setUser(null);
  };

  if (isChecking) {
    return (
      <main className="flex min-h-screen items-center justify-center text-muted" role="status">
        Loading...
      </main>
    );
  }

  if (user) {
    return <Workspace user={user} onUserChange={setUser} onSignOut={handleSignOut} />;
  }

  return <AuthScreen onAuthenticated={setUser} initialError={sessionError} />;
};

const AuthScreen = ({
  onAuthenticated,
  initialError,
}: {
  onAuthenticated: (user: User) => void;
  initialError: string | null;
}) => {
  const [mode, setMode] = useState<Mode>("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      onAuthenticated(
        mode === "signin"
          ? await login(username, password)
          : await register(username, password, displayName.trim())
      );
    } catch (cause) {
      setError(errorMessage(cause, "Unable to sign in."));
      setIsSubmitting(false);
    }
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
  };

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-navy p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div
          aria-hidden="true"
          className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-blue/30 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-purple/40 blur-3xl"
        />
        <div className="relative flex items-center gap-2.5 text-lg font-semibold">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-yellow text-navy">
            <BoardIcon className="h-5 w-5" />
          </span>
          Kanban Studio
        </div>
        <div className="relative max-w-md">
          <h2 className="text-4xl font-semibold leading-tight tracking-tight">
            Plan, track, and ship together.
          </h2>
          <p className="mt-4 text-base leading-7 text-white/70">
            Shared boards for every project, with priorities, due dates, owners, and
            an AI assistant that can reshape your board on request.
          </p>
        </div>
        <p className="relative text-sm text-white/50">Boards, people, and progress in one place.</p>
      </section>

      <section className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 text-lg font-semibold text-navy lg:hidden">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-yellow text-navy">
              <BoardIcon className="h-5 w-5" />
            </span>
            Kanban Studio
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-navy">
            {mode === "signin" ? "Welcome back" : "Create your account"}
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            {mode === "signin"
              ? "Sign in to open your boards."
              : "Start with a fresh board in seconds."}
          </p>

          <div className="mt-6 grid grid-cols-2 rounded-xl bg-column p-1 text-sm font-semibold" role="tablist">
            {(["signin", "register"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={mode === option}
                onClick={() => switchMode(option)}
                className={clsx(
                  "rounded-lg py-1.5 transition",
                  mode === option ? "bg-surface text-navy shadow-sm" : "text-muted hover:text-ink"
                )}
              >
                {option === "signin" ? "Sign in" : "Register"}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink">Username</span>
              <input
                name="username"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="field"
                required
              />
            </label>
            {mode === "register" && (
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-ink">
                  Display name <span className="font-normal text-muted">(optional)</span>
                </span>
                <input
                  name="display_name"
                  autoComplete="name"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  className="field"
                />
              </label>
            )}
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink">Password</span>
              <input
                name="password"
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                minLength={mode === "register" ? 8 : undefined}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="field"
                required
              />
            </label>
            <ErrorText>{error}</ErrorText>
            <button type="submit" disabled={isSubmitting} className="btn-primary w-full !py-2.5">
              {mode === "signin" ? "Sign in" : "Create account"}
            </button>
          </form>

          {mode === "signin" && (
            <p className="mt-6 rounded-lg border border-dashed border-stroke-strong px-3 py-2 text-xs text-muted">
              Demo account: <span className="font-semibold text-ink">user</span> /{" "}
              <span className="font-semibold text-ink">password</span>
            </p>
          )}
        </div>
      </section>
    </main>
  );
};

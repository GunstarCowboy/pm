"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import clsx from "clsx";
import { KanbanBoard } from "@/components/KanbanBoard";
import { MyWork } from "@/components/MyWork";
import { NotificationBell } from "@/components/NotificationBell";
import {
  Avatar,
  BoardIcon,
  CheckIcon,
  ErrorText,
  LogoutIcon,
  MenuIcon,
  Modal,
  ModalHeader,
  PlusIcon,
  SettingsIcon,
} from "@/components/ui";
import { createBoard, errorMessage, listBoards, updateProfile } from "@/lib/api";
import { usePeriodicRefresh } from "@/lib/usePeriodicRefresh";
import type { BoardSummary, User } from "@/lib/kanban";

const LAST_BOARD_KEY = "kanban-studio:last-board";

type WorkspaceProps = {
  user: User;
  onUserChange: (user: User) => void;
  onSignOut: () => void;
};

export const Workspace = ({ user, onUserChange, onSignOut }: WorkspaceProps) => {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"new-board" | "profile" | null>(null);
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [view, setView] = useState<"board" | "my-work">("board");
  const [cardToOpen, setCardToOpen] = useState<string | null>(null);

  const applyBoards = useCallback((next: BoardSummary[]) => {
    setBoards(next);
    setError(null);
    setSelectedId((current) => {
      if (current && next.some((board) => board.id === current)) {
        return current;
      }
      const remembered = localStorage.getItem(LAST_BOARD_KEY);
      return next.find((board) => board.id === remembered)?.id ?? next[0]?.id ?? null;
    });
  }, []);

  const showError = (cause: unknown) =>
    setError(errorMessage(cause, "Unable to load your boards."));

  const refreshBoards = useCallback(
    () => listBoards().then(applyBoards, showError),
    [applyBoards]
  );

  useEffect(() => {
    listBoards().then(applyBoards, showError);
  }, [applyBoards]);

  usePeriodicRefresh(() => void listBoards().then(applyBoards, () => undefined));

  const selectBoard = (boardId: string, cardId: string | null = null) => {
    setView("board");
    setCardToOpen(cardId);
    setSelectedId(boardId);
    localStorage.setItem(LAST_BOARD_KEY, boardId);
    setIsNavOpen(false);
  };

  const owned = boards?.filter((board) => board.role === "owner") ?? [];
  const shared = boards?.filter((board) => board.role !== "owner") ?? [];

  const sidebar = (
    <nav
      aria-label="Boards"
      className="flex h-full w-72 flex-col bg-navy text-white/90"
    >
      <div className="flex items-center gap-2.5 px-5 py-5 text-base font-semibold text-white">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-yellow text-navy">
          <BoardIcon />
        </span>
        <span className="flex-1">Kanban Studio</span>
        <NotificationBell
          onOpen={(boardId, cardId) => {
            // The board list may not include a board shared moments ago.
            void refreshBoards();
            selectBoard(boardId, cardId);
          }}
        />
      </div>

      <div className="px-3">
        <button
          type="button"
          onClick={() => setDialog("new-board")}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold text-white transition hover:bg-white/15"
        >
          <PlusIcon /> New board
        </button>
      </div>

      <div className="mt-3 px-3">
        <button
          type="button"
          onClick={() => {
            setView("my-work");
            setIsNavOpen(false);
          }}
          aria-current={view === "my-work" ? "page" : undefined}
          className={clsx(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition",
            view === "my-work" ? "bg-white/15 text-white" : "hover:bg-white/5"
          )}
        >
          <CheckIcon /> My work
        </button>
      </div>

      <div className="scrollbar-thin mt-4 flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        <BoardGroup
          title="My boards"
          boards={owned}
          selectedId={view === "board" ? selectedId : null}
          onSelect={selectBoard}
        />
        <BoardGroup
          title="Shared with me"
          boards={shared}
          selectedId={view === "board" ? selectedId : null}
          onSelect={selectBoard}
        />
      </div>

      <div className="flex items-center gap-3 border-t border-white/10 px-4 py-4">
        <Avatar user={user} className="!ring-white/20" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{user.display_name}</p>
          <p className="truncate text-xs text-white/50">@{user.username}</p>
        </div>
        <button
          type="button"
          onClick={() => setDialog("profile")}
          className="rounded-lg p-2 text-white/60 transition hover:bg-white/10 hover:text-white"
          aria-label="Account settings"
        >
          <SettingsIcon />
        </button>
        <button
          type="button"
          onClick={onSignOut}
          className="rounded-lg p-2 text-white/60 transition hover:bg-white/10 hover:text-white"
          aria-label="Sign out"
        >
          <LogoutIcon />
        </button>
      </div>
    </nav>
  );

  return (
    <div className="flex h-screen overflow-hidden">
      <div className="hidden lg:block">{sidebar}</div>
      {isNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="animate-slide-in-right">{sidebar}</div>
          <button
            type="button"
            aria-label="Close menu"
            className="flex-1 bg-navy/40"
            onClick={() => setIsNavOpen(false)}
          />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-stroke bg-surface px-4 py-2 lg:hidden">
          <button
            type="button"
            className="btn-ghost !p-2"
            onClick={() => setIsNavOpen(true)}
            aria-label="Open menu"
          >
            <MenuIcon className="h-5 w-5" />
          </button>
          <span className="font-semibold text-navy">Kanban Studio</span>
        </div>

        {error && (
          <div className="p-6">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
        {boards === null && !error && (
          <p role="status" className="p-8 text-muted">
            Loading boards...
          </p>
        )}
        {view === "my-work" && <MyWork onOpenCard={selectBoard} />}
        {view === "board" && boards !== null && selectedId === null && (
          <EmptyState onCreate={() => setDialog("new-board")} />
        )}
        {view === "board" && selectedId && (
          <KanbanBoard
            key={`${selectedId}:${cardToOpen ?? ""}`}
            boardId={selectedId}
            initialCardId={cardToOpen}
            user={user}
            onBoardsChanged={refreshBoards}
          />
        )}
      </div>

      {dialog === "new-board" && (
        <NewBoardDialog
          onClose={() => setDialog(null)}
          onCreated={async (boardId) => {
            setDialog(null);
            await refreshBoards();
            selectBoard(boardId);
          }}
        />
      )}
      {dialog === "profile" && (
        <ProfileDialog
          user={user}
          onClose={() => setDialog(null)}
          onSaved={(updated) => {
            onUserChange(updated);
            setDialog(null);
          }}
        />
      )}
    </div>
  );
};

const BoardGroup = ({
  title,
  boards,
  selectedId,
  onSelect,
}: {
  title: string;
  boards: BoardSummary[];
  selectedId: string | null;
  onSelect: (boardId: string) => void;
}) => (
  <section>
    <h2 className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/40">
      {title}
    </h2>
    {boards.length === 0 ? (
      <p className="px-2 text-xs text-white/40">None yet</p>
    ) : (
      <ul className="space-y-0.5">
        {boards.map((board) => {
          const progress = board.card_count ? Math.round((board.done_count / board.card_count) * 100) : 0;
          return (
            <li key={board.id}>
              <button
                type="button"
                onClick={() => onSelect(board.id)}
                aria-current={board.id === selectedId ? "page" : undefined}
                className={clsx(
                  "group w-full rounded-lg px-2.5 py-2 text-left transition",
                  board.id === selectedId ? "bg-white/15 text-white" : "hover:bg-white/5"
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{board.title}</span>
                  <span className="text-[11px] text-white/40">{board.card_count}</span>
                </span>
                <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-white/10">
                  <span
                    className="block h-full rounded-full bg-yellow"
                    style={{ width: `${progress}%` }}
                  />
                </span>
                {board.role !== "owner" && (
                  <span className="mt-1 block truncate text-[11px] text-white/40">
                    {board.owner.display_name} · {board.role}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    )}
  </section>
);

const EmptyState = ({ onCreate }: { onCreate: () => void }) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
    <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue/10 text-blue">
      <BoardIcon className="h-7 w-7" />
    </span>
    <div>
      <h1 className="text-xl font-semibold text-navy">No boards yet</h1>
      <p className="mt-1 text-sm text-muted">Create a board to start planning your project.</p>
    </div>
    <button type="button" className="btn-primary" onClick={onCreate}>
      <PlusIcon /> Create a board
    </button>
  </div>
);

const NewBoardDialog = ({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (boardId: string) => void;
}) => {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      const board = await createBoard(title, description);
      onCreated(board.id);
    } catch (cause) {
      setError(errorMessage(cause, "Unable to create the board."));
      setIsSaving(false);
    }
  };

  return (
    <Modal title="New board" onClose={onClose}>
      <ModalHeader title="New board" onClose={onClose} />
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Board name</span>
          <input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Website relaunch"
            className="field"
            required
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Description</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
            placeholder="What is this board for?"
            className="field resize-none"
          />
        </label>
        <p className="text-xs text-muted">
          Starts with Backlog, Discovery, In Progress, Review, and Done columns.
        </p>
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={isSaving || !title.trim()}>
            Create board
          </button>
        </div>
      </form>
    </Modal>
  );
};

const ProfileDialog = ({
  user,
  onClose,
  onSaved,
}: {
  user: User;
  onClose: () => void;
  onSaved: (user: User) => void;
}) => {
  const [displayName, setDisplayName] = useState(user.display_name);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      onSaved(
        await updateProfile({
          display_name: displayName,
          ...(newPassword ? { current_password: currentPassword, new_password: newPassword } : {}),
        })
      );
    } catch (cause) {
      setError(errorMessage(cause, "Unable to save your profile."));
      setIsSaving(false);
    }
  };

  return (
    <Modal title="Account settings" onClose={onClose}>
      <ModalHeader title="Account settings" onClose={onClose} />
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div className="flex items-center gap-3">
          <Avatar user={{ ...user, display_name: displayName || user.display_name }} size="lg" />
          <div>
            <p className="font-semibold text-navy">@{user.username}</p>
            <p className="text-xs text-muted">Others can share boards with you using this username.</p>
          </div>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Display name</span>
          <input
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            className="field"
            required
          />
        </label>
        <fieldset className="space-y-3 rounded-xl border border-stroke p-4">
          <legend className="px-1 text-sm font-medium">Change password</legend>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">Current password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              className="field"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-muted">New password</span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={8}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              className="field"
            />
          </label>
        </fieldset>
        <ErrorText>{error}</ErrorText>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={isSaving}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
};

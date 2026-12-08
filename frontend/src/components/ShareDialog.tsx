"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Avatar, ErrorText, Modal, ModalHeader, TrashIcon } from "@/components/ui";
import * as api from "@/lib/api";
import type { BoardData, Member, Role, User } from "@/lib/kanban";

type ShareRole = Exclude<Role, "owner">;

type ShareDialogProps = {
  board: BoardData;
  user: User;
  onClose: () => void;
  onMembersChange: (members: Member[]) => void;
  onBoardsChanged: () => void;
};

const ROLE_HELP: Record<Role, string> = {
  owner: "Full control, including sharing and deleting the board",
  editor: "Can edit cards, columns, and use the assistant",
  viewer: "Can view the board and comment",
};

export const ShareDialog = ({
  board,
  user,
  onClose,
  onMembersChange,
  onBoardsChanged,
}: ShareDialogProps) => {
  const isOwner = board.role === "owner";
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<ShareRole>("editor");
  const [suggestions, setSuggestions] = useState<User[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const query = username.trim();
    if (!isOwner || query.length < 2) {
      return;
    }
    const timer = setTimeout(() => {
      api.searchUsers(query).then(
        (users) =>
          setSuggestions(users.filter((found) => !board.members.some((m) => m.id === found.id))),
        () => setSuggestions([])
      );
    }, 200);
    return () => clearTimeout(timer);
  }, [username, isOwner, board.members]);

  const run = async (operation: () => Promise<void>) => {
    setIsSaving(true);
    setError(null);
    try {
      await operation();
    } catch (cause) {
      setError(api.errorMessage(cause, "Unable to update sharing."));
    } finally {
      setIsSaving(false);
    }
  };

  const handleInvite = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      onMembersChange(await api.addMember(board.id, username.trim(), role));
      setUsername("");
      setSuggestions([]);
      onBoardsChanged();
    });
  };

  const handleRoleChange = (member: Member, next: ShareRole) =>
    run(async () => onMembersChange(await api.updateMember(board.id, member.id, next)));

  const handleRemove = (member: Member) =>
    run(async () => {
      await api.removeMember(board.id, member.id);
      if (member.id === user.id) {
        onClose();
        onBoardsChanged();
        return;
      }
      onMembersChange(board.members.filter((item) => item.id !== member.id));
      onBoardsChanged();
    });

  const handleDeleteBoard = () => {
    if (window.confirm(`Delete “${board.title}” for everyone? This cannot be undone.`)) {
      void run(async () => {
        await api.deleteBoard(board.id);
        onClose();
        onBoardsChanged();
      });
    }
  };

  const visibleSuggestions = username.trim().length >= 2 ? suggestions : [];

  return (
    <Modal title="Share board" onClose={onClose}>
      <ModalHeader title={`Share “${board.title}”`} onClose={onClose} />
      <div className="space-y-5 p-5">
        {isOwner && (
          <form onSubmit={handleInvite} className="space-y-2">
            <label htmlFor="share-username" className="block text-sm font-medium">
              Invite by username
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  id="share-username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="username"
                  autoComplete="off"
                  className="field"
                />
                {visibleSuggestions.length > 0 && (
                  <ul
                    role="listbox"
                    aria-label="Matching users"
                    className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-lg border border-stroke bg-surface shadow-md"
                  >
                    {visibleSuggestions.map((found) => (
                      <li key={found.id} role="option" aria-selected={false}>
                        <button
                          type="button"
                          onClick={() => {
                            setUsername(found.username);
                            setSuggestions([]);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-muted"
                        >
                          <Avatar user={found} size="sm" />
                          <span className="font-medium">{found.display_name}</span>
                          <span className="text-muted">@{found.username}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <select
                aria-label="Role for new member"
                value={role}
                onChange={(event) => setRole(event.target.value as ShareRole)}
                className="field !w-auto"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <button type="submit" className="btn-primary" disabled={isSaving || !username.trim()}>
                Invite
              </button>
            </div>
          </form>
        )}

        <ErrorText>{error}</ErrorText>

        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            People with access
          </h3>
          <ul className="divide-y divide-stroke">
            {board.members.map((member) => (
              <li key={member.id} className="flex items-center gap-3 py-2.5">
                <Avatar user={member} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {member.display_name}
                    {member.id === user.id && <span className="text-muted"> (you)</span>}
                  </p>
                  <p className="truncate text-xs text-muted" title={ROLE_HELP[member.role]}>
                    @{member.username}
                  </p>
                </div>
                {isOwner && member.role !== "owner" ? (
                  <>
                    <select
                      aria-label={`Role for ${member.display_name}`}
                      value={member.role}
                      disabled={isSaving}
                      onChange={(event) => void handleRoleChange(member, event.target.value as ShareRole)}
                      className="field !w-auto !py-1 text-xs"
                    >
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleRemove(member)}
                      className="btn-ghost !p-1.5 hover:!text-rose-600"
                      aria-label={`Remove ${member.display_name}`}
                    >
                      <TrashIcon />
                    </button>
                  </>
                ) : (
                  <span className="rounded-md bg-column px-2 py-0.5 text-xs font-semibold capitalize text-muted">
                    {member.role}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        <div className="flex justify-between gap-2 border-t border-stroke pt-4">
          {isOwner ? (
            <button type="button" className="btn-danger" disabled={isSaving} onClick={handleDeleteBoard}>
              <TrashIcon /> Delete board
            </button>
          ) : (
            <button
              type="button"
              className="btn-danger"
              disabled={isSaving}
              onClick={() => void handleRemove(board.members.find((m) => m.id === user.id)!)}
            >
              Leave board
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
};

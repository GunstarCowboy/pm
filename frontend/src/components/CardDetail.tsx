"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  Avatar,
  CloseIcon,
  ErrorText,
  Modal,
  SendIcon,
  TrashIcon,
} from "@/components/ui";
import * as api from "@/lib/api";
import {
  PRIORITIES,
  canEdit,
  formatRelativeTime,
  type BoardData,
  type Card,
  type Comment,
  type Priority,
  type User,
} from "@/lib/kanban";

type CardDetailProps = {
  board: BoardData;
  card: Card;
  user: User;
  isBusy: boolean;
  onClose: () => void;
  onUpdate: (changes: api.CardChanges) => Promise<boolean>;
  onMove: (columnId: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onCommentCountChange: (count: number) => void;
};

export const CardDetail = ({
  board,
  card,
  user,
  isBusy,
  onClose,
  onUpdate,
  onMove,
  onDelete,
  onCommentCountChange,
}: CardDetailProps) => {
  const editable = canEdit(board.role);
  const [title, setTitle] = useState(card.title);
  const [details, setDetails] = useState(card.details);
  const [labelDraft, setLabelDraft] = useState("");
  const columnId = board.columns.find((column) => column.cardIds.includes(card.id))?.id ?? "";

  const commitText = async (field: "title" | "details") => {
    const value = (field === "title" ? title : details).trim();
    const reset = () => (field === "title" ? setTitle(card.title) : setDetails(card.details));
    if (value === card[field] || (field === "title" && !value)) {
      reset();
      return;
    }
    if (!(await onUpdate({ [field]: value }))) {
      reset();
    }
  };

  const addLabel = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const label = labelDraft.trim();
    if (!label) return;
    if (await onUpdate({ labels: [...card.labels, label] })) {
      setLabelDraft("");
    }
  };

  const handleDelete = () => {
    if (window.confirm(`Delete “${card.title}”? This cannot be undone.`)) {
      void onDelete();
    }
  };

  // Saves are queued by the board, so fields stay editable while one is pending.
  const disabled = !editable;

  return (
    <Modal title={`Card: ${card.title}`} onClose={onClose} size="lg">
      <div className="flex items-start gap-3 border-b border-stroke px-6 py-4">
        <div className="min-w-0 flex-1">
          <textarea
            aria-label="Card title"
            value={title}
            disabled={disabled}
            rows={1}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => void commitText("title")}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            className="-ml-1.5 w-full resize-none rounded-md bg-transparent px-1.5 py-0.5 text-lg font-semibold text-navy outline-none [field-sizing:content] hover:bg-surface-muted focus:bg-surface-muted disabled:hover:bg-transparent"
          />
          <p className="mt-0.5 text-xs text-muted">
            Created {formatRelativeTime(card.created_at)} · Updated {formatRelativeTime(card.updated_at)}
            {card.review_at && ` · In review ${new Date(card.review_at).toLocaleString()}`}
            {card.done_at && ` · Done ${new Date(card.done_at).toLocaleString()}`}
          </p>
        </div>
        <button type="button" onClick={onClose} className="btn-ghost !p-1.5" aria-label="Close">
          <CloseIcon />
        </button>
      </div>

      <div className="grid gap-6 p-6 md:grid-cols-[1fr_220px]">
        <div className="min-w-0 space-y-6">
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Description</h3>
            <textarea
              aria-label="Card details"
              value={details}
              disabled={disabled}
              onChange={(event) => setDetails(event.target.value)}
              onBlur={() => void commitText("details")}
              rows={5}
              placeholder={editable ? "Add more detail..." : "No description."}
              className="field resize-y"
            />
          </section>
          <Comments
            boardId={board.id}
            cardId={card.id}
            user={user}
            isOwner={board.role === "owner"}
            onCountChange={onCommentCountChange}
          />
        </div>

        <aside className="space-y-4 max-md:order-first">
          <Field label="Status">
            <select
              aria-label="Status"
              value={columnId}
              disabled={disabled}
              onChange={(event) => void onMove(event.target.value)}
              className="field"
            >
              {board.columns.map((column) => (
                <option key={column.id} value={column.id}>
                  {column.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select
              aria-label="Priority"
              value={card.priority ?? ""}
              disabled={disabled}
              onChange={(event) =>
                void onUpdate({ priority: (event.target.value || null) as Priority | null })
              }
              className="field"
            >
              <option value="">None</option>
              {PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {priority[0].toUpperCase() + priority.slice(1)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Assignee">
            <select
              aria-label="Assignee"
              value={card.assignee_id ?? ""}
              disabled={disabled}
              onChange={(event) => void onUpdate({ assignee_id: event.target.value || null })}
              className="field"
            >
              <option value="">Unassigned</option>
              {board.members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.display_name}
                  {member.id === user.id ? " (me)" : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Due date">
            <input
              type="date"
              aria-label="Due date"
              value={card.due_date ?? ""}
              disabled={disabled}
              onChange={(event) => void onUpdate({ due_date: event.target.value || null })}
              className="field"
            />
          </Field>
          <Field label="Labels">
            <div className="flex flex-wrap gap-1.5">
              {card.labels.map((label) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-1 rounded-md bg-blue/10 px-2 py-0.5 text-xs font-medium text-[#14709c]"
                >
                  {label}
                  {editable && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void onUpdate({ labels: card.labels.filter((item) => item !== label) })}
                      aria-label={`Remove label ${label}`}
                      className="rounded hover:text-rose-600"
                    >
                      <CloseIcon className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
              {!editable && card.labels.length === 0 && <span className="text-xs text-muted">None</span>}
            </div>
            {editable && (
              <form onSubmit={addLabel} className="mt-2">
                <input
                  aria-label="Add label"
                  value={labelDraft}
                  disabled={isBusy}
                  maxLength={24}
                  onChange={(event) => setLabelDraft(event.target.value)}
                  placeholder="Add label + Enter"
                  className="field !py-1.5 text-xs"
                />
              </form>
            )}
          </Field>
          {editable && (
            <button type="button" className="btn-danger w-full" disabled={isBusy} onClick={handleDelete}>
              <TrashIcon /> Delete card
            </button>
          )}
        </aside>
      </div>
    </Modal>
  );
};

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted">{label}</p>
    {children}
  </div>
);

const Comments = ({
  boardId,
  cardId,
  user,
  isOwner,
  onCountChange,
}: {
  boardId: string;
  cardId: string;
  user: User;
  isOwner: boolean;
  onCountChange: (count: number) => void;
}) => {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPosting, setIsPosting] = useState(false);

  useEffect(() => {
    api.listComments(boardId, cardId).then(setComments, (cause) =>
      setError(api.errorMessage(cause, "Unable to load comments."))
    );
  }, [boardId, cardId]);

  const update = (next: Comment[]) => {
    setComments(next);
    onCountChange(next.length);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!body.trim() || !comments) return;
    setIsPosting(true);
    setError(null);
    try {
      update([...comments, await api.addComment(boardId, cardId, body)]);
      setBody("");
    } catch (cause) {
      setError(api.errorMessage(cause, "Unable to post the comment."));
    } finally {
      setIsPosting(false);
    }
  };

  const handleDelete = async (commentId: string) => {
    if (!comments) return;
    try {
      await api.deleteComment(boardId, cardId, commentId);
      update(comments.filter((comment) => comment.id !== commentId));
    } catch (cause) {
      setError(api.errorMessage(cause, "Unable to delete the comment."));
    }
  };

  return (
    <section aria-label="Comments">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
        Comments {comments && comments.length > 0 && `(${comments.length})`}
      </h3>
      {comments === null && !error && <p className="text-sm text-muted">Loading comments...</p>}
      <ul className="space-y-4">
        {comments?.map((comment) => (
          <li key={comment.id} className="group flex gap-3">
            <Avatar user={comment.author} size="sm" className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-xs">
                <span className="font-semibold text-ink">{comment.author.display_name}</span>{" "}
                <span className="text-muted">{formatRelativeTime(comment.created_at)}</span>
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">{comment.body}</p>
            </div>
            {(comment.author.id === user.id || isOwner) && (
              <button
                type="button"
                onClick={() => void handleDelete(comment.id)}
                className="self-start rounded p-1 text-muted opacity-0 transition hover:text-rose-600 focus:opacity-100 group-hover:opacity-100"
                aria-label="Delete comment"
              >
                <TrashIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={handleSubmit} className="mt-4 flex items-start gap-3">
        <Avatar user={user} size="sm" className="mt-1.5" />
        <div className="flex flex-1 gap-2">
          <textarea
            aria-label="Write a comment"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.currentTarget.form?.requestSubmit();
              }
            }}
            rows={2}
            placeholder="Write a comment..."
            className="field resize-none"
          />
          <button
            type="submit"
            disabled={isPosting || !body.trim()}
            className="btn-primary self-end !p-2.5"
            aria-label="Post comment"
          >
            <SendIcon />
          </button>
        </div>
      </form>
      {error && (
        <div className="mt-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </section>
  );
};

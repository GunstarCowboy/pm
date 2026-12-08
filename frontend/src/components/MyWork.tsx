"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { CalendarIcon, ErrorText, PriorityBadge } from "@/components/ui";
import { errorMessage, listMyCards } from "@/lib/api";
import { usePeriodicRefresh } from "@/lib/usePeriodicRefresh";
import { dueStatus, formatDueDate, type AssignedCard, type DueStatus } from "@/lib/kanban";

type Group = DueStatus | "none";

const GROUPS: { key: Group; title: string; accent: string }[] = [
  { key: "overdue", title: "Overdue", accent: "bg-rose-500" },
  { key: "today", title: "Due today", accent: "bg-amber-500" },
  { key: "soon", title: "Due in the next 3 days", accent: "bg-yellow" },
  { key: "later", title: "Later", accent: "bg-blue" },
  { key: "none", title: "No due date", accent: "bg-stroke-strong" },
];

const groupOf = (item: AssignedCard): Group =>
  item.card.due_date ? dueStatus(item.card.due_date) : "none";

type MyWorkProps = {
  onOpenCard: (boardId: string, cardId: string) => void;
};

/** Open cards assigned to the signed-in user across every board, by due date. */
export const MyWork = ({ onOpenCard }: MyWorkProps) => {
  const [items, setItems] = useState<AssignedCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listMyCards().then(setItems, (cause) =>
      setError(errorMessage(cause, "Unable to load your work."))
    );
  }, []);

  usePeriodicRefresh(() => void listMyCards().then(setItems, () => undefined));

  return (
    <main className="scrollbar-thin flex-1 overflow-y-auto">
      <header className="border-b border-stroke bg-surface px-5 py-5 md:px-8">
        <h1 className="text-2xl font-semibold tracking-tight text-navy">My work</h1>
        <p className="mt-1 text-sm text-muted">
          Open cards assigned to you across all boards. Cards in a board&apos;s last column count as done.
        </p>
      </header>
      <div className="mx-auto max-w-4xl space-y-8 p-5 md:p-8">
        <ErrorText>{error}</ErrorText>
        {items === null && !error && (
          <p role="status" className="text-muted">
            Loading your work...
          </p>
        )}
        {items?.length === 0 && (
          <div className="rounded-xl border border-dashed border-stroke-strong p-10 text-center">
            <p className="font-semibold text-navy">Nothing assigned to you</p>
            <p className="mt-1 text-sm text-muted">
              Assign yourself a card from its detail dialog and it will show up here.
            </p>
          </div>
        )}
        {items &&
          GROUPS.map(({ key, title, accent }) => {
            const group = items.filter((item) => groupOf(item) === key);
            if (group.length === 0) {
              return null;
            }
            return (
              <section key={key} aria-label={title}>
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-navy">
                  <span aria-hidden="true" className={clsx("h-2 w-2 rounded-full", accent)} />
                  {title}
                  <span className="rounded-full bg-column px-2 text-xs text-muted">{group.length}</span>
                </h2>
                <ul className="divide-y divide-stroke overflow-hidden rounded-xl border border-stroke bg-surface shadow-sm">
                  {group.map(({ card, board_id, board_title, column_title }) => (
                    <li key={card.id}>
                      <button
                        type="button"
                        onClick={() => onOpenCard(board_id, card.id)}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-surface-muted"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink">{card.title}</span>
                          <span className="block truncate text-xs text-muted">
                            {board_title} · {column_title}
                          </span>
                        </span>
                        {card.priority && <PriorityBadge priority={card.priority} />}
                        {card.due_date && (
                          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted">
                            <CalendarIcon className="h-3.5 w-3.5" />
                            {formatDueDate(card.due_date)}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
      </div>
    </main>
  );
};

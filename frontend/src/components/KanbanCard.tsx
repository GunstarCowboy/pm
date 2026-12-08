import clsx from "clsx";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Avatar, CalendarIcon, ChatIcon, PriorityBadge } from "@/components/ui";
import { dueStatus, formatDueDate, formatRelativeTime, type Card, type Member } from "@/lib/kanban";

const DUE_STYLES = {
  overdue: "bg-rose-50 text-rose-700",
  today: "bg-amber-50 text-amber-700",
  soon: "bg-amber-50/60 text-amber-700",
  later: "text-muted",
};

const CardBody = ({ card, assignee }: { card: Card; assignee?: Member }) => {
  const hasFooter = card.priority || card.due_date || card.comment_count > 0 || assignee;
  return (
    <>
      {card.labels.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {card.labels.map((label) => (
            <span
              key={label}
              className="rounded bg-blue/10 px-1.5 py-0.5 text-[11px] font-medium text-[#14709c]"
            >
              {label}
            </span>
          ))}
        </div>
      )}
      <h3 className="text-sm font-medium leading-snug text-ink">{card.title}</h3>
      {card.details && (
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{card.details}</p>
      )}
      {(card.review_at || card.done_at) && (
        <p className="mt-2 text-[11px] text-muted">
          {card.review_at && (
            <span title={new Date(card.review_at).toLocaleString()}>
              Review {formatRelativeTime(card.review_at)}
            </span>
          )}
          {card.review_at && card.done_at && " · "}
          {card.done_at && (
            <span title={new Date(card.done_at).toLocaleString()}>
              Done {formatRelativeTime(card.done_at)}
            </span>
          )}
        </p>
      )}
      {hasFooter && (
        <div className="mt-3 flex items-center gap-1.5">
          {card.priority && <PriorityBadge priority={card.priority} />}
          {card.due_date && (
            <span
              className={clsx(
                "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                DUE_STYLES[dueStatus(card.due_date)]
              )}
              title={`Due ${card.due_date}`}
            >
              <CalendarIcon className="h-3 w-3" />
              {formatDueDate(card.due_date)}
            </span>
          )}
          {card.comment_count > 0 && (
            <span
              className="inline-flex items-center gap-1 text-[11px] text-muted"
              aria-label={`${card.comment_count} comments`}
            >
              <ChatIcon className="h-3 w-3" />
              {card.comment_count}
            </span>
          )}
          {assignee && <Avatar user={assignee} size="sm" className="ml-auto" />}
        </div>
      )}
    </>
  );
};

type KanbanCardProps = {
  card: Card;
  assignee?: Member;
  draggable: boolean;
  onOpen: (cardId: string) => void;
};

export const KanbanCard = ({ card, assignee, draggable, onOpen }: KanbanCardProps) => {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    disabled: !draggable,
  });

  return (
    <article
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={clsx(
        "group relative rounded-lg border border-stroke bg-surface p-3 shadow-sm transition-shadow hover:border-stroke-strong hover:shadow-md",
        isDragging && "opacity-40"
      )}
      {...listeners}
      data-testid={`card-${card.id}`}
    >
      <button
        type="button"
        onClick={() => onOpen(card.id)}
        className="absolute inset-0 rounded-lg"
        aria-label={`Open ${card.title}`}
      />
      <CardBody card={card} assignee={assignee} />
    </article>
  );
};

export const KanbanCardPreview = ({ card, assignee }: { card: Card; assignee?: Member }) => (
  <article className="rounded-lg border border-stroke bg-surface p-3 shadow-lg">
    <CardBody card={card} assignee={assignee} />
  </article>
);

import clsx from "clsx";
import { useState, type FormEvent } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { KanbanCard } from "@/components/KanbanCard";
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon, TrashIcon } from "@/components/ui";
import type { Card, Column, Member } from "@/lib/kanban";

const COLUMN_ACCENTS = ["#888888", "#209dd7", "#753991", "#ecad0a", "#16a34a", "#032147"];

type KanbanColumnProps = {
  column: Column;
  index: number;
  columnCount: number;
  cards: Card[];
  membersById: Record<string, Member>;
  editable: boolean;
  isBusy: boolean;
  canDelete: boolean;
  onRename: (columnId: string, title: string) => Promise<boolean>;
  onDelete: (columnId: string) => Promise<boolean>;
  onMove: (columnId: string, position: number) => Promise<boolean>;
  onAddCard: (columnId: string, title: string) => Promise<boolean>;
  onOpenCard: (cardId: string) => void;
};

export const KanbanColumn = ({
  column,
  index,
  columnCount,
  cards,
  membersById,
  editable,
  isBusy,
  canDelete,
  onRename,
  onDelete,
  onMove,
  onAddCard,
  onOpenCard,
}: KanbanColumnProps) => {
  const { setNodeRef, isOver } = useDroppable({ id: column.id, disabled: !editable });
  const [title, setTitle] = useState(column.title);

  const commitTitle = async () => {
    const nextTitle = title.trim();
    if (!nextTitle || nextTitle === column.title || !(await onRename(column.id, nextTitle))) {
      setTitle(column.title);
    }
  };

  const handleDelete = () => {
    const message = column.cardIds.length
      ? `Delete “${column.title}” and its ${column.cardIds.length} card(s)?`
      : `Delete “${column.title}”?`;
    if (window.confirm(message)) {
      void onDelete(column.id);
    }
  };

  return (
    <section
      ref={setNodeRef}
      className={clsx(
        "flex max-h-full w-[272px] shrink-0 flex-col rounded-xl bg-column transition",
        isOver && "ring-2 ring-blue/50"
      )}
      aria-label={column.title}
      data-testid={`column-${column.id}`}
    >
      <div className="group flex items-center gap-2 px-3 pb-2 pt-3">
        <span
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: COLUMN_ACCENTS[index % COLUMN_ACCENTS.length] }}
        />
        {editable ? (
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => void commitTitle()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.currentTarget.blur();
              }
              if (event.key === "Escape") {
                setTitle(column.title);
                event.currentTarget.blur();
              }
            }}
            disabled={isBusy}
            className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-sm font-semibold text-navy outline-none transition hover:bg-white/60 focus:bg-white"
            aria-label="Column title"
          />
        ) : (
          <h2 className="min-w-0 flex-1 truncate px-1 text-sm font-semibold text-navy">{column.title}</h2>
        )}
        <span className="rounded-full bg-white/70 px-2 py-0.5 text-xs font-semibold text-muted">
          {cards.length}
        </span>
        {editable && (
          <span className="flex opacity-0 transition focus-within:opacity-100 group-hover:opacity-100">
            <button
              type="button"
              onClick={() => void onMove(column.id, index - 1)}
              disabled={isBusy || index === 0}
              className="rounded-md p-1 text-muted hover:bg-white hover:text-ink disabled:invisible"
              aria-label={`Move column ${column.title} left`}
            >
              <ChevronLeftIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void onMove(column.id, index + 1)}
              disabled={isBusy || index === columnCount - 1}
              className="rounded-md p-1 text-muted hover:bg-white hover:text-ink disabled:invisible"
              aria-label={`Move column ${column.title} right`}
            >
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </button>
          </span>
        )}
        {editable && canDelete && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={isBusy}
            className="rounded-md p-1 text-muted opacity-0 transition hover:bg-white hover:text-rose-600 focus:opacity-100 group-hover:opacity-100"
            aria-label={`Delete column ${column.title}`}
          >
            <TrashIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="scrollbar-thin flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        <SortableContext items={cards.map((card) => card.id)} strategy={verticalListSortingStrategy}>
          {cards.map((card) => (
            <KanbanCard
              key={card.id}
              card={card}
              assignee={card.assignee_id ? membersById[card.assignee_id] : undefined}
              draggable={editable && !isBusy}
              onOpen={onOpenCard}
            />
          ))}
        </SortableContext>
        {cards.length === 0 && (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-stroke-strong px-3 py-6 text-center text-xs text-muted">
            {editable ? "Drop a card here" : "No cards"}
          </div>
        )}
      </div>

      {editable && <QuickAdd onAdd={(cardTitle) => onAddCard(column.id, cardTitle)} isBusy={isBusy} />}
    </section>
  );
};

const QuickAdd = ({ onAdd, isBusy }: { onAdd: (title: string) => Promise<boolean>; isBusy: boolean }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [title, setTitle] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (title.trim() && (await onAdd(title.trim()))) {
      setTitle("");
    }
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        disabled={isBusy}
        onClick={() => setIsOpen(true)}
        className="m-2 mt-0 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-muted transition hover:bg-white/70 hover:text-ink"
      >
        <PlusIcon /> Add a card
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2 p-2 pt-0">
      <textarea
        autoFocus
        value={title}
        disabled={isBusy}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
          if (event.key === "Escape") {
            setIsOpen(false);
            setTitle("");
          }
        }}
        placeholder="Card title"
        rows={2}
        className="field resize-none shadow-sm"
      />
      <div className="flex items-center gap-2">
        <button type="submit" disabled={isBusy || !title.trim()} className="btn-primary">
          Add card
        </button>
        <button
          type="button"
          onClick={() => {
            setIsOpen(false);
            setTitle("");
          }}
          className="btn-ghost"
        >
          Cancel
        </button>
      </div>
    </form>
  );
};

"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { ActivityDrawer } from "@/components/ActivityDrawer";
import { BoardChat } from "@/components/BoardChat";
import { BoardReports } from "@/components/BoardReports";
import { CardDetail } from "@/components/CardDetail";
import { KanbanCardPreview } from "@/components/KanbanCard";
import { KanbanColumn } from "@/components/KanbanColumn";
import { ShareDialog } from "@/components/ShareDialog";
import {
  ActivityIcon,
  ChartIcon,
  Avatar,
  CloseIcon,
  ErrorText,
  PlusIcon,
  SearchIcon,
  ShareIcon,
  SparkIcon,
} from "@/components/ui";
import * as api from "@/lib/api";
import { usePeriodicRefresh } from "@/lib/usePeriodicRefresh";
import {
  PRIORITIES,
  canEdit,
  cardMatchesFilter,
  dueStatus,
  emptyFilter,
  isFilterActive,
  moveCard,
  type BoardData,
  type Card,
  type CardFilter,
  type Member,
  type User,
} from "@/lib/kanban";

type KanbanBoardProps = {
  boardId: string;
  user: User;
  onBoardsChanged: () => void;
  /** Open this card's detail dialog once the board loads. */
  initialCardId?: string | null;
};

type Panel = "chat" | "activity" | "reports" | "share" | null;

export const KanbanBoard = ({
  boardId,
  user,
  onBoardsChanged,
  initialCardId = null,
}: KanbanBoardProps) => {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isChatSending, setIsChatSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [openCardId, setOpenCardId] = useState<string | null>(initialCardId);
  const [panel, setPanel] = useState<Panel>(null);
  const [filter, setFilter] = useState<CardFilter>(emptyFilter);
  const pendingRef = useRef(0);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const loadBoard = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setBoard(await api.getBoard(boardId));
    } catch (cause) {
      setError(api.errorMessage(cause, "Unable to load the board."));
    } finally {
      setIsLoading(false);
    }
  }, [boardId]);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  // Pick up other people's changes. Skipped while the user is changing the
  // board, and discarded if a save started meanwhile so it cannot be undone.
  usePeriodicRefresh(() => {
    if (!board || pendingRef.current > 0 || activeCardId || isChatSending) {
      return;
    }
    const queue = queueRef.current;
    api.getBoard(boardId).then(
      (next) => {
        if (queueRef.current === queue) {
          setBoard(next);
        }
      },
      () => undefined // Try again on the next tick.
    );
  });

  /**
   * Saves run one after another in the order they were requested, so quick
   * successive edits (e.g. details then priority) are never dropped.
   * Resolves to whether this save succeeded.
   */
  const runMutation = <T,>(
    operation: () => Promise<T>,
    applyResult: (result: T) => void,
    rollback?: () => void
  ): Promise<boolean> => {
    pendingRef.current += 1;
    setIsSaving(true);
    setError(null);
    const run = queueRef.current.then(async () => {
      try {
        applyResult(await operation());
        onBoardsChanged();
        return true;
      } catch (cause) {
        rollback?.();
        setError(api.errorMessage(cause, "Unable to save the change."));
        return false;
      } finally {
        pendingRef.current -= 1;
        if (pendingRef.current === 0) {
          setIsSaving(false);
        }
      }
    });
    queueRef.current = run;
    return run;
  };

  const updateBoardState = (update: (current: BoardData) => BoardData) =>
    setBoard((current) => (current ? update(current) : current));

  const putCard = (card: Card) =>
    updateBoardState((current) => ({ ...current, cards: { ...current.cards, [card.id]: card } }));

  const visibleCardIds = useMemo(() => {
    if (!board || !isFilterActive(filter)) {
      return null;
    }
    return new Set(
      Object.values(board.cards)
        .filter((card) => cardMatchesFilter(card, filter))
        .map((card) => card.id)
    );
  }, [board, filter]);

  if (isLoading) {
    return (
      <main className="flex flex-1 items-center justify-center text-muted" role="status">
        Loading board...
      </main>
    );
  }

  if (!board) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-5 text-center">
        <ErrorText>{error ?? "Unable to load the board."}</ErrorText>
        <button type="button" onClick={() => void loadBoard()} className="btn-primary">
          Retry
        </button>
      </main>
    );
  }

  const editable = canEdit(board.role);
  const isBusy = isSaving || isChatSending;
  const cards = Object.values(board.cards);
  const doneColumn = board.columns[board.columns.length - 1];
  const doneCount = doneColumn?.cardIds.length ?? 0;
  const overdueCount = cards.filter(
    (card) =>
      card.due_date &&
      dueStatus(card.due_date) === "overdue" &&
      !doneColumn?.cardIds.includes(card.id)
  ).length;
  const membersById = Object.fromEntries(board.members.map((member) => [member.id, member]));

  const handleDragStart = (event: DragStartEvent) => setActiveCardId(String(event.active.id));

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveCardId(null);
    if (!editable || isBusy || pendingRef.current > 0 || !over || active.id === over.id) {
      return;
    }
    const cardId = String(active.id);
    const nextColumns = moveCard(board.columns, cardId, String(over.id));
    if (nextColumns === board.columns) {
      return;
    }
    const destination = nextColumns.find((column) => column.cardIds.includes(cardId))!;
    setBoard({ ...board, columns: nextColumns });
    void runMutation(
      () => api.moveCard(board.id, cardId, destination.id, destination.cardIds.indexOf(cardId)),
      setBoard,
      () => setBoard(board)
    );
  };

  const moveToColumn = (cardId: string, columnId: string) => {
    const target = board.columns.find((column) => column.id === columnId)!;
    const position = target.cardIds.filter((id) => id !== cardId).length;
    return runMutation(() => api.moveCard(board.id, cardId, columnId, position), setBoard);
  };

  const handleRenameColumn = (columnId: string, title: string) =>
    runMutation(
      () => api.renameColumn(board.id, columnId, title),
      (column) =>
        updateBoardState((current) => ({
          ...current,
          columns: current.columns.map((item) => (item.id === columnId ? column : item)),
        }))
    );

  const handleDeleteColumn = (columnId: string) =>
    runMutation(
      () => api.deleteColumn(board.id, columnId),
      () =>
        updateBoardState((current) => {
          const removed = new Set(current.columns.find((c) => c.id === columnId)?.cardIds);
          return {
            ...current,
            columns: current.columns.filter((column) => column.id !== columnId),
            cards: Object.fromEntries(
              Object.entries(current.cards).filter(([id]) => !removed.has(id))
            ),
          };
        })
    );

  const handleMoveColumn = (columnId: string, position: number) =>
    runMutation(() => api.moveColumn(board.id, columnId, position), setBoard);

  const handleAddColumn = (title: string) =>
    runMutation(
      () => api.createColumn(board.id, title),
      (column) => updateBoardState((current) => ({ ...current, columns: [...current.columns, column] }))
    );

  const handleAddCard = (columnId: string, title: string) =>
    runMutation(
      () => api.createCard(board.id, columnId, title),
      (card) =>
        updateBoardState((current) => ({
          ...current,
          cards: { ...current.cards, [card.id]: card },
          columns: current.columns.map((column) =>
            column.id === columnId ? { ...column, cardIds: [...column.cardIds, card.id] } : column
          ),
        }))
    );

  const handleUpdateCard = (cardId: string, changes: api.CardChanges) =>
    runMutation(() => api.updateCard(board.id, cardId, changes), putCard);

  const handleDeleteCard = (cardId: string) =>
    runMutation(
      () => api.deleteCard(board.id, cardId),
      () => {
        setOpenCardId(null);
        updateBoardState((current) => ({
          ...current,
          cards: Object.fromEntries(Object.entries(current.cards).filter(([id]) => id !== cardId)),
          columns: current.columns.map((column) => ({
            ...column,
            cardIds: column.cardIds.filter((id) => id !== cardId),
          })),
        }));
      }
    );

  const handleBoardDetails = (changes: { title?: string; description?: string }) =>
    runMutation(() => api.updateBoard(board.id, changes), setBoard);

  const handleMembersChange = (members: Member[]) =>
    updateBoardState((current) => ({ ...current, members }));

  const openCard = openCardId ? board.cards[openCardId] : null;
  const activeCard = activeCardId ? board.cards[activeCardId] : null;

  return (
    <main aria-busy={isBusy} className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-stroke bg-surface px-5 pb-4 pt-5 md:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 max-sm:basis-full">
            <BoardTitle
              key={`${board.title}\n${board.description}`}
              title={board.title}
              description={board.description}
              editable={editable && !isBusy}
              onSave={handleBoardDetails}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPanel("share")}
              className="mr-1 flex -space-x-2"
              aria-label={`${board.members.length} members`}
            >
              {board.members.slice(0, 5).map((member) => (
                <Avatar key={member.id} user={member} />
              ))}
              {board.members.length > 5 && (
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-column text-xs font-semibold ring-2 ring-white">
                  +{board.members.length - 5}
                </span>
              )}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setPanel("share")}>
              <ShareIcon /> <span className="max-sm:sr-only">Share</span>
            </button>
            <button type="button" className="btn-secondary" onClick={() => setPanel("activity")}>
              <ActivityIcon /> <span className="max-sm:sr-only">Activity</span>
            </button>
            <button type="button" className="btn-secondary" onClick={() => setPanel("reports")}>
              <ChartIcon /> <span className="max-sm:sr-only">Reports</span>
            </button>
            {editable && (
              <button type="button" className="btn-primary" onClick={() => setPanel("chat")}>
                <SparkIcon /> <span className="max-sm:sr-only">Assistant</span>
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <label className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <span className="sr-only">Search cards</span>
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={filter.query}
              onChange={(event) => setFilter({ ...filter, query: event.target.value })}
              placeholder="Search cards"
              className="field !py-1.5 !pl-9"
            />
          </label>
          <select
            aria-label="Filter by priority"
            value={filter.priority}
            onChange={(event) =>
              setFilter({ ...filter, priority: event.target.value as CardFilter["priority"] })
            }
            className="field !w-auto !py-1.5"
          >
            <option value="">All priorities</option>
            {PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {priority[0].toUpperCase() + priority.slice(1)}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by assignee"
            value={filter.assigneeId}
            onChange={(event) => setFilter({ ...filter, assigneeId: event.target.value })}
            className="field !w-auto !py-1.5"
          >
            <option value="">Everyone</option>
            <option value={user.id}>Assigned to me</option>
            <option value="unassigned">Unassigned</option>
            {board.members
              .filter((member) => member.id !== user.id)
              .map((member) => (
                <option key={member.id} value={member.id}>
                  {member.display_name}
                </option>
              ))}
          </select>
          {isFilterActive(filter) && (
            <button type="button" className="btn-ghost" onClick={() => setFilter(emptyFilter)}>
              <CloseIcon /> Clear
            </button>
          )}
          <dl className="ml-auto flex items-center gap-4 text-xs text-muted">
            <Stat label="Cards" value={cards.length} />
            <Stat label="Done" value={`${cards.length ? Math.round((doneCount / cards.length) * 100) : 0}%`} />
            <Stat label="Overdue" value={overdueCount} highlight={overdueCount > 0} />
            {!editable && (
              <span className="rounded-md bg-column px-2 py-0.5 font-semibold text-muted">
                View only
              </span>
            )}
          </dl>
        </div>
        {error && (
          <div className="mt-3">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </header>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <section className="scrollbar-thin flex min-h-0 flex-1 gap-4 overflow-x-auto p-5 md:px-8">
          {board.columns.map((column, index) => (
            <KanbanColumn
              key={`${column.id}:${column.title}`}
              column={column}
              index={index}
              columnCount={board.columns.length}
              cards={column.cardIds
                .filter((cardId) => !visibleCardIds || visibleCardIds.has(cardId))
                .map((cardId) => board.cards[cardId])}
              membersById={membersById}
              editable={editable}
              isBusy={isBusy}
              canDelete={board.columns.length > 1}
              onRename={handleRenameColumn}
              onDelete={handleDeleteColumn}
              onMove={handleMoveColumn}
              onAddCard={handleAddCard}
              onOpenCard={setOpenCardId}
            />
          ))}
          {editable && <AddColumn onAdd={handleAddColumn} isBusy={isBusy} />}
        </section>
        <DragOverlay>
          {activeCard ? (
            <div className="w-[272px] rotate-2">
              <KanbanCardPreview card={activeCard} assignee={membersById[activeCard.assignee_id ?? ""]} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {openCard && (
        <CardDetail
          key={openCard.id}
          board={board}
          card={openCard}
          user={user}
          isBusy={isBusy}
          onClose={() => setOpenCardId(null)}
          onUpdate={(changes) => handleUpdateCard(openCard.id, changes)}
          onMove={(columnId) => moveToColumn(openCard.id, columnId)}
          onDelete={() => handleDeleteCard(openCard.id)}
          onCommentCountChange={(count) =>
            updateBoardState((current) => ({
              ...current,
              cards: {
                ...current.cards,
                [openCard.id]: { ...current.cards[openCard.id], comment_count: count },
              },
            }))
          }
        />
      )}
      {panel === "chat" && (
        <BoardChat
          boardId={board.id}
          onClose={() => setPanel(null)}
          onBoardUpdate={(next) => {
            setBoard(next);
            onBoardsChanged();
          }}
          onSendingChange={setIsChatSending}
          isBoardBusy={isSaving}
        />
      )}
      {panel === "activity" && <ActivityDrawer boardId={board.id} onClose={() => setPanel(null)} />}
      {panel === "reports" && (
        <BoardReports
          boardId={board.id}
          onClose={() => setPanel(null)}
          onOpenCard={(cardId) => {
            setPanel(null);
            setOpenCardId(cardId);
          }}
        />
      )}
      {panel === "share" && (
        <ShareDialog
          board={board}
          user={user}
          onClose={() => setPanel(null)}
          onMembersChange={handleMembersChange}
          onBoardsChanged={onBoardsChanged}
        />
      )}
    </main>
  );
};

const Stat = ({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: number | string;
  highlight?: boolean;
}) => (
  <div className="flex items-baseline gap-1.5">
    <dt>{label}</dt>
    <dd className={highlight ? "font-semibold text-rose-600" : "font-semibold text-ink"}>{value}</dd>
  </div>
);

const BoardTitle = ({
  title,
  description,
  editable,
  onSave,
}: {
  title: string;
  description: string;
  editable: boolean;
  onSave: (changes: { title?: string; description?: string }) => Promise<boolean>;
}) => {
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftDescription, setDraftDescription] = useState(description);

  const commit = async (field: "title" | "description") => {
    const value = (field === "title" ? draftTitle : draftDescription).trim();
    const original = field === "title" ? title : description;
    const reset = field === "title" ? () => setDraftTitle(title) : () => setDraftDescription(description);
    if (value === original || (field === "title" && !value)) {
      reset();
      return;
    }
    if (!(await onSave({ [field]: value }))) {
      reset();
    }
  };

  if (!editable) {
    return (
      <>
        <h1 className="truncate text-2xl font-semibold tracking-tight text-navy">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </>
    );
  }

  const blurOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") event.currentTarget.blur();
  };

  return (
    <>
      <h1 className="sr-only">{title}</h1>
      <input
        aria-label="Board title"
        value={draftTitle}
        onChange={(event) => setDraftTitle(event.target.value)}
        onBlur={() => void commit("title")}
        onKeyDown={blurOnEnter}
        className="-ml-1.5 w-full rounded-md bg-transparent px-1.5 text-2xl font-semibold tracking-tight text-navy outline-none transition hover:bg-surface-muted focus:bg-surface-muted"
      />
      <input
        aria-label="Board description"
        value={draftDescription}
        onChange={(event) => setDraftDescription(event.target.value)}
        onBlur={() => void commit("description")}
        onKeyDown={blurOnEnter}
        placeholder="Add a description"
        className="-ml-1.5 mt-0.5 w-full rounded-md bg-transparent px-1.5 text-sm text-muted outline-none transition placeholder:text-muted/60 hover:bg-surface-muted focus:bg-surface-muted"
      />
    </>
  );
};

const AddColumn = ({ onAdd, isBusy }: { onAdd: (title: string) => Promise<boolean>; isBusy: boolean }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [title, setTitle] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (title.trim() && (await onAdd(title.trim()))) {
      setTitle("");
      setIsOpen(false);
    }
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        disabled={isBusy}
        onClick={() => setIsOpen(true)}
        className="flex h-12 w-[272px] shrink-0 items-center justify-center gap-2 rounded-xl border border-dashed border-stroke-strong text-sm font-semibold text-muted transition hover:border-blue hover:text-blue"
      >
        <PlusIcon /> Add column
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="w-[272px] shrink-0 space-y-2 rounded-xl bg-column p-3">
      <input
        autoFocus
        aria-label="New column title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Column title"
        className="field"
        onKeyDown={(event) => event.key === "Escape" && setIsOpen(false)}
      />
      <div className="flex gap-2">
        <button type="submit" disabled={isBusy || !title.trim()} className="btn-primary">
          Add column
        </button>
        <button type="button" className="btn-ghost" onClick={() => setIsOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
};

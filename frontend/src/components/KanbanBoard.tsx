"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  closestCorners,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { KanbanColumn } from "@/components/KanbanColumn";
import { KanbanCardPreview } from "@/components/KanbanCardPreview";
import {
  createCard,
  deleteCard,
  getBoard,
  moveBoardCard,
  renameColumn,
  updateCard,
} from "@/lib/board-api";
import { moveCard, type BoardData } from "@/lib/kanban";

type KanbanBoardProps = {
  onSignOut?: () => void;
};

export const KanbanBoard = ({ onSignOut }: KanbanBoardProps) => {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const loadBoard = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setBoard(await getBoard());
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to load the board."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  const runMutation = async <T,>(
    operation: () => Promise<T>,
    applyResult: (result: T) => void,
    rollback?: () => void
  ): Promise<boolean> => {
    if (savingRef.current) {
      return false;
    }
    savingRef.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const result = await operation();
      applyResult(result);
      return true;
    } catch (cause) {
      rollback?.();
      setError(
        cause instanceof Error ? cause.message : "Unable to save the change."
      );
      return false;
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveCardId(event.active.id as string);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveCardId(null);

    if (
      !board ||
      isSaving ||
      savingRef.current ||
      !over ||
      active.id === over.id
    ) {
      return;
    }

    const cardId = String(active.id);
    const nextColumns = moveCard(board.columns, cardId, String(over.id));
    if (nextColumns === board.columns) {
      return;
    }
    const destination = nextColumns.find((column) =>
      column.cardIds.includes(cardId)
    );
    if (!destination) {
      return;
    }

    setBoard({ ...board, columns: nextColumns });
    void runMutation(
      () =>
        moveBoardCard(
          cardId,
          destination.id,
          destination.cardIds.indexOf(cardId)
        ),
      setBoard,
      () => setBoard(board)
    );
  };

  const handleRenameColumn = (columnId: string, title: string) =>
    runMutation(
      () => renameColumn(columnId, title),
      (updatedColumn) => {
        setBoard((current) =>
          current
            ? {
                ...current,
                columns: current.columns.map((column) =>
                  column.id === columnId ? updatedColumn : column
                ),
              }
            : current
        );
      }
    );

  const handleAddCard = (columnId: string, title: string, details: string) =>
    runMutation(
      () => createCard(columnId, title, details),
      (card) => {
        setBoard((current) =>
          current
            ? {
                ...current,
                cards: { ...current.cards, [card.id]: card },
                columns: current.columns.map((column) =>
                  column.id === columnId
                    ? { ...column, cardIds: [...column.cardIds, card.id] }
                    : column
                ),
              }
            : current
        );
      }
    );

  const handleEditCard = (cardId: string, title: string, details: string) =>
    runMutation(
      () => updateCard(cardId, title, details),
      (card) => {
        setBoard((current) =>
          current
            ? { ...current, cards: { ...current.cards, [card.id]: card } }
            : current
        );
      }
    );

  const handleDeleteCard = (columnId: string, cardId: string) =>
    runMutation(
      () => deleteCard(cardId),
      () => {
        setBoard((current) =>
          current
            ? {
                ...current,
                cards: Object.fromEntries(
                  Object.entries(current.cards).filter(
                    ([id]) => id !== cardId
                  )
                ),
                columns: current.columns.map((column) =>
                  column.id === columnId
                    ? {
                        ...column,
                        cardIds: column.cardIds.filter((id) => id !== cardId),
                      }
                    : column
                ),
              }
            : current
        );
      }
    );

  const cardsById = useMemo(() => board?.cards ?? {}, [board?.cards]);

  if (isLoading) {
    return (
      <main
        className="flex min-h-screen items-center justify-center px-5"
        role="status"
      >
        Loading board...
      </main>
    );
  }

  if (!board) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-5 text-center">
        <p role="alert">{error ?? "Unable to load the board."}</p>
        <button
          type="button"
          onClick={() => void loadBoard()}
          className="rounded-full bg-[var(--secondary-purple)] px-5 py-3 text-sm font-semibold text-white"
        >
          Retry
        </button>
      </main>
    );
  }

  const activeCard = activeCardId ? cardsById[activeCardId] : null;

  return (
    <main
      aria-busy={isSaving}
      className="mx-auto flex min-h-screen max-w-[1560px] flex-col gap-8 px-5 pb-12 pt-8 md:px-8 md:pt-12"
    >
      {error && (
        <p role="alert" className="text-sm font-semibold text-[var(--secondary-purple)]">
          {error}
        </p>
      )}
      <header className="flex flex-col gap-6 border-b border-[var(--stroke)] pb-7 md:gap-8 md:pb-9">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[var(--gray-text)]">
              Single Board Kanban
            </p>
            <h1 className="mt-2 font-display text-4xl font-normal italic tracking-tight text-[var(--navy-dark)] md:text-5xl">
              Kanban Studio
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-[var(--gray-text)] md:text-base">
              Keep momentum visible. Rename columns, drag cards between stages,
              and capture quick notes without getting buried in settings.
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-3">
            <div className="rounded-2xl border border-[var(--stroke)] bg-[var(--surface-strong)] px-5 py-4 shadow-[var(--shadow)]">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--gray-text)]">
                Focus
              </p>
              <p className="mt-1 text-lg font-semibold text-[var(--primary-blue)]">
                One board. Five columns. Zero clutter.
              </p>
            </div>
            {onSignOut && (
              <button
                type="button"
                disabled={isSaving}
                onClick={onSignOut}
                className="rounded-full border border-[var(--stroke)] bg-[var(--surface-strong)] px-4 py-2 text-sm font-semibold text-[var(--gray-text)] transition hover:border-[var(--primary-blue)] hover:text-[var(--navy-dark)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary-blue)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Sign out
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {board.columns.map((column, index) => (
            <div
              key={column.id}
              className="flex items-center gap-2 rounded-full border border-[var(--stroke)] bg-[var(--surface-strong)]/70 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-[var(--navy-dark)]"
            >
              <span className="font-display text-sm italic text-[var(--primary-blue)]">
                0{index + 1}
              </span>
              {column.title}
            </div>
          ))}
        </div>
      </header>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <section className="grid grid-cols-1 gap-5 overflow-x-auto pb-3 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(240px,1fr))]">
          {board.columns.map((column) => (
            <KanbanColumn
              key={column.id}
              column={column}
              cards={column.cardIds.map((cardId) => board.cards[cardId])}
              onRename={handleRenameColumn}
              onAddCard={handleAddCard}
              onEditCard={handleEditCard}
              onDeleteCard={handleDeleteCard}
              isBusy={isSaving}
            />
          ))}
        </section>
        <DragOverlay>
          {activeCard ? (
            <div className="w-[260px]">
              <KanbanCardPreview card={activeCard} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </main>
  );
};

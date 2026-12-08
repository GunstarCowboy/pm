export type Priority = "low" | "medium" | "high" | "urgent";
export type Role = "owner" | "editor" | "viewer";

export type User = {
  id: string;
  username: string;
  display_name: string;
};

export type Member = User & { role: Role };

export type Card = {
  id: string;
  title: string;
  details: string;
  priority: Priority | null;
  due_date: string | null;
  assignee_id: string | null;
  labels: string[];
  comment_count: number;
  review_at: string | null;
  done_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Column = {
  id: string;
  title: string;
  cardIds: string[];
};

export type BoardData = {
  id: string;
  title: string;
  description: string;
  role: Role;
  columns: Column[];
  cards: Record<string, Card>;
  members: Member[];
};

export type BoardSummary = {
  id: string;
  title: string;
  description: string;
  role: Role;
  owner: User;
  member_count: number;
  card_count: number;
  done_count: number;
  updated_at: string;
};

export type AssignedCard = {
  card: Card;
  board_id: string;
  board_title: string;
  column_id: string;
  column_title: string;
};

export type AppNotification = {
  id: number;
  actor: User | null;
  board_id: string;
  card_id: string | null;
  message: string;
  created_at: string;
  read: boolean;
};

export type Comment = {
  id: string;
  card_id: string;
  author: User;
  body: string;
  created_at: string;
};

export type Activity = {
  id: number;
  user: User | null;
  message: string;
  created_at: string;
};

export const PRIORITIES: Priority[] = ["urgent", "high", "medium", "low"];

export const canEdit = (role: Role) => role !== "viewer";

export type CardFilter = {
  query: string;
  priority: Priority | "";
  assigneeId: string;
};

export const emptyFilter: CardFilter = { query: "", priority: "", assigneeId: "" };

export const isFilterActive = (filter: CardFilter) =>
  Boolean(filter.query.trim() || filter.priority || filter.assigneeId);

export const cardMatchesFilter = (card: Card, filter: CardFilter) => {
  const query = filter.query.trim().toLowerCase();
  if (
    query &&
    ![card.title, card.details, ...card.labels].some((text) =>
      text.toLowerCase().includes(query)
    )
  ) {
    return false;
  }
  if (filter.priority && card.priority !== filter.priority) {
    return false;
  }
  if (filter.assigneeId === "unassigned") {
    return card.assignee_id === null;
  }
  return !filter.assigneeId || card.assignee_id === filter.assigneeId;
};

export type DueStatus = "overdue" | "today" | "soon" | "later";

/** Compare an ISO date (YYYY-MM-DD) with today's local date. */
export const dueStatus = (dueDate: string, today = new Date()): DueStatus => {
  const [year, month, day] = dueDate.split("-").map(Number);
  const due = new Date(year, month - 1, day);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((due.getTime() - start.getTime()) / 86_400_000);
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  if (days <= 3) return "soon";
  return "later";
};

export const formatDueDate = (dueDate: string) => {
  const [year, month, day] = dueDate.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
};

export const formatRelativeTime = (iso: string, now = Date.now()) => {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
};

const isColumnId = (columns: Column[], id: string) =>
  columns.some((column) => column.id === id);

const findColumnId = (columns: Column[], id: string) => {
  if (isColumnId(columns, id)) {
    return id;
  }
  return columns.find((column) => column.cardIds.includes(id))?.id;
};

export const moveCard = (
  columns: Column[],
  activeId: string,
  overId: string
): Column[] => {
  const activeColumnId = findColumnId(columns, activeId);
  const overColumnId = findColumnId(columns, overId);

  if (!activeColumnId || !overColumnId) {
    return columns;
  }

  const activeColumn = columns.find((column) => column.id === activeColumnId);
  const overColumn = columns.find((column) => column.id === overColumnId);

  if (!activeColumn || !overColumn) {
    return columns;
  }

  const isOverColumn = isColumnId(columns, overId);

  if (activeColumnId === overColumnId) {
    if (isOverColumn) {
      const nextCardIds = activeColumn.cardIds.filter(
        (cardId) => cardId !== activeId
      );
      nextCardIds.push(activeId);
      return columns.map((column) =>
        column.id === activeColumnId
          ? { ...column, cardIds: nextCardIds }
          : column
      );
    }

    const oldIndex = activeColumn.cardIds.indexOf(activeId);
    const newIndex = activeColumn.cardIds.indexOf(overId);

    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) {
      return columns;
    }

    const nextCardIds = [...activeColumn.cardIds];
    nextCardIds.splice(oldIndex, 1);
    nextCardIds.splice(newIndex, 0, activeId);

    return columns.map((column) =>
      column.id === activeColumnId
        ? { ...column, cardIds: nextCardIds }
        : column
    );
  }

  const activeIndex = activeColumn.cardIds.indexOf(activeId);
  if (activeIndex === -1) {
    return columns;
  }

  const nextActiveCardIds = [...activeColumn.cardIds];
  nextActiveCardIds.splice(activeIndex, 1);

  const nextOverCardIds = [...overColumn.cardIds];
  if (isOverColumn) {
    nextOverCardIds.push(activeId);
  } else {
    const overIndex = overColumn.cardIds.indexOf(overId);
    const insertIndex = overIndex === -1 ? nextOverCardIds.length : overIndex;
    nextOverCardIds.splice(insertIndex, 0, activeId);
  }

  return columns.map((column) => {
    if (column.id === activeColumnId) {
      return { ...column, cardIds: nextActiveCardIds };
    }
    if (column.id === overColumnId) {
      return { ...column, cardIds: nextOverCardIds };
    }
    return column;
  });
};

// ---- Reports (GET /api/boards/{id}/reports) ----

export type ReportCard = {
  id: string;
  title: string;
  column_title: string;
  assignee_id: string | null;
  priority: Priority | null;
  due_date: string | null;
  days: number | null;
};

export type Durations = { count: number; median_days: number | null; p85_days: number | null };
export type GroupDuration = { key: string; user: User | null; count: number; median_days: number | null };
export type UserCount = { user: User | null; count: number };

export type BoardReports = {
  generated_at: string;
  days: number;
  since: string;
  review_column_id: string | null;
  done_column_id: string;
  snapshot: {
    total: number;
    open: number;
    done: number;
    columns: { id: string; title: string; count: number }[];
    open_by_priority: Record<Priority | "none", number>;
  };
  workload: { user: User | null; open: number; high_priority: number; overdue: number }[];
  due: {
    overdue: number;
    due_this_week: number;
    later: number;
    no_date: number;
    overdue_cards: ReportCard[];
  };
  throughput: { week_start: string; count: number }[];
  cycle_time: {
    completed: number;
    missing_done_time: number;
    lead: Durations;
    review: Durations;
    by_priority: GroupDuration[];
    by_assignee: GroupDuration[];
  };
  review_queue: ReportCard[];
  aging: { buckets: { label: string; count: number }[]; stale: ReportCard[] };
  labels: { label: string; open: number; done: number; median_cycle_days: number | null }[];
  collaboration: {
    activity: UserCount[];
    most_discussed: { id: string; title: string; comments: number }[];
  };
  flow: {
    time_in_column: { id: string; title: string; stays: number; average_days: number | null }[];
    reopened: number;
    completed_by: UserCount[];
    cumulative: { date: string; counts: number[] }[];
  };
};

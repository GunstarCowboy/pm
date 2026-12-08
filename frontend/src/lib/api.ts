import type {
  Activity,
  AppNotification,
  AssignedCard,
  BoardData,
  BoardReports,
  BoardSummary,
  Card,
  Column,
  Comment,
  Member,
  Priority,
  Role,
  User,
} from "@/lib/kanban";

import { ApiError } from "@/lib/errors";

export { ApiError, errorMessage } from "@/lib/errors";

const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

const describeError = (status: number, body: unknown) => {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") {
    return detail;
  }
  // FastAPI validation errors: [{msg: "Value error, ..."}]
  if (Array.isArray(detail) && typeof detail[0]?.msg === "string") {
    return detail[0].msg.replace(/^Value error, /, "");
  }
  return `Request failed (${status}). Please try again.`;
};

const request = async (path: string, options: RequestInit = {}) => {
  const headers = new Headers(options.headers);
  if (options.body) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${apiBaseUrl}/api${path}`, {
    ...options,
    headers,
    credentials: "include",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(describeError(response.status, body), response.status);
  }
  return response;
};

const json = async <T>(path: string, method = "GET", body?: unknown): Promise<T> => {
  const response = await request(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (await response.json()) as T;
};

const send = async (path: string, method: string) => {
  await request(path, { method });
};

const id = encodeURIComponent;

// ---- Auth and users ----

export const getMe = () => json<User>("/auth/me");

export const login = (username: string, password: string) =>
  json<User>("/auth/login", "POST", { username, password });

export const register = (username: string, password: string, displayName: string) =>
  json<User>("/auth/register", "POST", {
    username,
    password,
    display_name: displayName || null,
  });

export const logout = () => send("/auth/logout", "POST");

export const updateProfile = (changes: {
  display_name?: string;
  current_password?: string;
  new_password?: string;
}) => json<User>("/auth/me", "PATCH", changes);

export const searchUsers = (query: string) =>
  json<User[]>(`/users?q=${id(query)}`);

export const listMyCards = () => json<AssignedCard[]>("/me/cards");

export const listNotifications = () =>
  json<{ unread: number; items: AppNotification[] }>("/me/notifications");

export const markNotificationsRead = async (ids?: number[]) => {
  await request("/me/notifications/read", { method: "POST", body: JSON.stringify(ids ? { ids } : {}) });
};

// ---- Boards ----

export const listBoards = () => json<BoardSummary[]>("/boards");

export const createBoard = (title: string, description: string) =>
  json<BoardData>("/boards", "POST", { title, description });

export const getBoard = (boardId: string) => json<BoardData>(`/boards/${id(boardId)}`);

export const updateBoard = (
  boardId: string,
  changes: { title?: string; description?: string }
) => json<BoardData>(`/boards/${id(boardId)}`, "PATCH", changes);

export const deleteBoard = (boardId: string) => send(`/boards/${id(boardId)}`, "DELETE");

// ---- Members ----

export const addMember = (boardId: string, username: string, role: Exclude<Role, "owner">) =>
  json<Member[]>(`/boards/${id(boardId)}/members`, "POST", { username, role });

export const updateMember = (boardId: string, userId: string, role: Exclude<Role, "owner">) =>
  json<Member[]>(`/boards/${id(boardId)}/members/${id(userId)}`, "PATCH", { role });

export const removeMember = (boardId: string, userId: string) =>
  send(`/boards/${id(boardId)}/members/${id(userId)}`, "DELETE");

// ---- Columns ----

export const createColumn = (boardId: string, title: string) =>
  json<Column>(`/boards/${id(boardId)}/columns`, "POST", { title });

export const renameColumn = (boardId: string, columnId: string, title: string) =>
  json<Column>(`/boards/${id(boardId)}/columns/${id(columnId)}`, "PATCH", { title });

export const moveColumn = (boardId: string, columnId: string, position: number) =>
  json<BoardData>(`/boards/${id(boardId)}/columns/${id(columnId)}/move`, "PATCH", { position });

export const deleteColumn = (boardId: string, columnId: string) =>
  send(`/boards/${id(boardId)}/columns/${id(columnId)}`, "DELETE");

// ---- Cards ----

export type CardChanges = Partial<{
  title: string;
  details: string;
  priority: Priority | null;
  due_date: string | null;
  assignee_id: string | null;
  labels: string[];
}>;

export const createCard = (boardId: string, columnId: string, title: string, details = "") =>
  json<Card>(`/boards/${id(boardId)}/columns/${id(columnId)}/cards`, "POST", {
    title,
    details,
  });

export const updateCard = (boardId: string, cardId: string, changes: CardChanges) =>
  json<Card>(`/boards/${id(boardId)}/cards/${id(cardId)}`, "PATCH", changes);

export const deleteCard = (boardId: string, cardId: string) =>
  send(`/boards/${id(boardId)}/cards/${id(cardId)}`, "DELETE");

export const moveCard = (boardId: string, cardId: string, columnId: string, position: number) =>
  json<BoardData>(`/boards/${id(boardId)}/cards/${id(cardId)}/move`, "PATCH", {
    column_id: columnId,
    position,
  });

// ---- Comments and activity ----

export const listComments = (boardId: string, cardId: string) =>
  json<Comment[]>(`/boards/${id(boardId)}/cards/${id(cardId)}/comments`);

export const addComment = (boardId: string, cardId: string, body: string) =>
  json<Comment>(`/boards/${id(boardId)}/cards/${id(cardId)}/comments`, "POST", { body });

export const deleteComment = (boardId: string, cardId: string, commentId: string) =>
  send(`/boards/${id(boardId)}/cards/${id(cardId)}/comments/${id(commentId)}`, "DELETE");

export const listActivity = (boardId: string) =>
  json<Activity[]>(`/boards/${id(boardId)}/activity`);

export const getReports = (boardId: string, days: number) =>
  json<BoardReports>(`/boards/${id(boardId)}/reports?days=${days}`);

// ---- AI chat ----

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type ChatResponse = {
  response: string;
  board: BoardData;
};

export const getChatMessages = (boardId: string) =>
  json<ChatMessage[]>(`/boards/${id(boardId)}/chat`);

export const chatWithBoard = (boardId: string, question: string) =>
  json<ChatResponse>(`/boards/${id(boardId)}/chat`, "POST", { question });

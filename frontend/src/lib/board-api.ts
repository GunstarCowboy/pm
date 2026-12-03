import type { BoardData, Card, Column } from "@/lib/kanban";

const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";
const boardUrl = `${apiBaseUrl}/api/users/user-1/board`;

const request = async (
  path: string,
  options: RequestInit = {}
): Promise<Response> => {
  const headers = new Headers(options.headers);
  if (options.body) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${boardUrl}${path}`, {
    ...options,
    headers,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(
      typeof body?.detail === "string"
        ? body.detail
        : `Request failed (${response.status}). Please try again.`
    );
  }
  return response;
};

const requestJson = async <T>(
  path: string,
  options?: RequestInit
): Promise<T> => {
  const response = await request(path, options);
  return (await response.json()) as T;
};

export const getBoard = () => requestJson<BoardData>("");

export const renameColumn = (columnId: string, title: string) =>
  requestJson<Column>(`/columns/${encodeURIComponent(columnId)}`, {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });

export const createCard = (
  columnId: string,
  title: string,
  details: string
) =>
  requestJson<Card>(
    `/columns/${encodeURIComponent(columnId)}/cards`,
    {
      method: "POST",
      body: JSON.stringify({ title, details }),
    }
  );

export const updateCard = (
  cardId: string,
  title: string,
  details: string
) =>
  requestJson<Card>(`/cards/${encodeURIComponent(cardId)}`, {
    method: "PATCH",
    body: JSON.stringify({ title, details }),
  });

export const deleteCard = async (cardId: string): Promise<void> => {
  await request(`/cards/${encodeURIComponent(cardId)}`, {
    method: "DELETE",
  });
};

export const moveBoardCard = (
  cardId: string,
  columnId: string,
  position: number
) =>
  requestJson<BoardData>(
    `/cards/${encodeURIComponent(cardId)}/move`,
    {
      method: "PATCH",
      body: JSON.stringify({ column_id: columnId, position }),
    }
  );

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type ChatResponse = {
  response: string;
  board: BoardData;
};

export const getChatMessages = () => requestJson<ChatMessage[]>("/chat");

export const chatWithBoard = (question: string) =>
  requestJson<ChatResponse>("/chat", {
    method: "POST",
    body: JSON.stringify({ question }),
  });

"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  chatWithBoard,
  getChatMessages,
  type ChatMessage,
  type ChatResponse,
} from "@/lib/board-api";
import type { BoardData } from "@/lib/kanban";

type BoardChatProps = {
  onBoardUpdate: (board: BoardData) => void;
  onSendingChange: (isSending: boolean) => void;
  isBoardBusy: boolean;
};

export const BoardChat = ({
  onBoardUpdate,
  onSendingChange,
  isBoardBusy,
}: BoardChatProps) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getChatMessages().then(
      (history) => setMessages((current) => [...history, ...current]),
      (cause) =>
        setError(
          cause instanceof Error ? cause.message : "Unable to load the chat."
        )
    );
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion || isSending || isBoardBusy) {
      return;
    }

    setMessages((current) => [
      ...current,
      { role: "user", content: trimmedQuestion },
    ]);
    setQuestion("");
    setError(null);
    setIsSending(true);
    onSendingChange(true);
    try {
      const result: ChatResponse = await chatWithBoard(trimmedQuestion);
      setMessages((current) => [
        ...current,
        { role: "assistant", content: result.response },
      ]);
      onBoardUpdate(result.board);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to reach the AI."
      );
    } finally {
      setIsSending(false);
      onSendingChange(false);
    }
  };

  return (
    <aside
      aria-label="AI board chat"
      className="flex h-[300px] min-h-[260px] w-full flex-col rounded-[1.6rem] border border-[var(--stroke)] bg-[var(--surface-strong)] shadow-[var(--shadow)]"
    >
      <header className="border-b border-[var(--stroke)] px-5 py-4">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--gray-text)]">
          Board assistant
        </p>
      </header>

      <div
        className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <p className="text-sm leading-6 text-[var(--gray-text)]">
            Ask about the board or request card changes.
          </p>
        ) : (
          messages.map((message, index) => (
            <div
              key={`${message.role}-${index}`}
              className={
                message.role === "user"
                  ? "ml-8 rounded-2xl bg-[var(--primary-blue)]/12 px-4 py-3 text-sm text-[var(--navy-dark)]"
                  : "mr-8 rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] px-4 py-3 text-sm text-[var(--navy-dark)]"
              }
            >
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--gray-text)]">
                {message.role === "user" ? "You" : "Assistant"}
              </span>
              {message.content}
            </div>
          ))
        )}
        {isSending && (
          <p role="status" className="text-sm text-[var(--gray-text)]">
            Thinking...
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="px-5 pb-2 text-sm font-semibold text-[var(--secondary-purple)]">
          {error}
        </p>
      )}

      <form onSubmit={handleSubmit} className="border-t border-[var(--stroke)] p-4">
        <label htmlFor="board-chat-question" className="sr-only">
          Ask the board assistant
        </label>
        <textarea
          id="board-chat-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask about or update the board"
          rows={2}
          disabled={isSending}
          className="w-full resize-none rounded-xl border border-[var(--stroke)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--navy-dark)] outline-none transition focus:border-[var(--primary-blue)] disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={isSending || isBoardBusy || !question.trim()}
          className="mt-3 w-full rounded-full bg-[var(--secondary-purple)] px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </aside>
  );
};

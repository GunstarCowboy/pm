"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import clsx from "clsx";
import { Drawer, ErrorText, SendIcon, SparkIcon } from "@/components/ui";
import { chatWithBoard, errorMessage, getChatMessages, type ChatMessage } from "@/lib/api";
import type { BoardData } from "@/lib/kanban";

type BoardChatProps = {
  boardId: string;
  onClose: () => void;
  onBoardUpdate: (board: BoardData) => void;
  onSendingChange: (isSending: boolean) => void;
  isBoardBusy: boolean;
};

const SUGGESTIONS = [
  "Summarize what is in progress",
  "Which cards are overdue?",
  "Add a QA card to Review with high priority",
];

export const BoardChat = ({
  boardId,
  onClose,
  onBoardUpdate,
  onSendingChange,
  isBoardBusy,
}: BoardChatProps) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getChatMessages(boardId).then(
      (history) => setMessages((current) => [...history, ...current]),
      (cause) => setError(errorMessage(cause, "Unable to load the chat."))
    );
  }, [boardId]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages, isSending]);

  const send = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isSending || isBoardBusy) {
      return;
    }
    setMessages((current) => [...current, { role: "user", content: trimmed }]);
    setQuestion("");
    setError(null);
    setIsSending(true);
    onSendingChange(true);
    try {
      const result = await chatWithBoard(boardId, trimmed);
      setMessages((current) => [...current, { role: "assistant", content: result.response }]);
      onBoardUpdate(result.board);
    } catch (cause) {
      setError(errorMessage(cause, "Unable to reach the AI."));
    } finally {
      setIsSending(false);
      onSendingChange(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send(question);
  };

  return (
    <Drawer title="Board assistant" icon={SparkIcon} onClose={onClose}>
      <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto px-5 py-4" aria-live="polite">
        {messages.length === 0 && !isSending && (
          <div className="space-y-3">
            <p className="text-sm text-muted">
              Ask about this board or request changes. The assistant can create, edit, move, assign,
              and prioritize cards.
            </p>
            <div className="flex flex-col items-start gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={isBoardBusy}
                  onClick={() => void send(suggestion)}
                  className="rounded-full border border-stroke px-3 py-1.5 text-xs font-medium text-ink transition hover:border-blue hover:text-blue"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message, index) => (
          <div
            key={`${message.role}-${index}`}
            className={clsx(
              "max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm",
              message.role === "user"
                ? "ml-auto rounded-br-md bg-purple text-white"
                : "mr-auto rounded-bl-md bg-column text-ink"
            )}
          >
            <span className="sr-only">{message.role === "user" ? "You: " : "Assistant: "}</span>
            {message.content}
          </div>
        ))}
        {isSending && (
          <p role="status" className="mr-auto flex items-center gap-1.5 rounded-2xl bg-column px-3.5 py-2.5 text-sm text-muted">
            Thinking...
          </p>
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <div className="px-5 pb-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-end gap-2 border-t border-stroke p-4">
        <label htmlFor="board-chat-question" className="sr-only">
          Ask the board assistant
        </label>
        <textarea
          id="board-chat-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="Ask about or update the board"
          rows={2}
          disabled={isSending}
          className="field resize-none"
        />
        <button
          type="submit"
          disabled={isSending || isBoardBusy || !question.trim()}
          className="btn-primary !p-2.5"
          aria-label="Send"
        >
          <SendIcon />
        </button>
      </form>
    </Drawer>
  );
};

"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Avatar, BellIcon, ErrorText } from "@/components/ui";
import { errorMessage, listNotifications, markNotificationsRead } from "@/lib/api";
import { usePeriodicRefresh } from "@/lib/usePeriodicRefresh";
import { formatRelativeTime, type AppNotification } from "@/lib/kanban";

type NotificationBellProps = {
  onOpen: (boardId: string, cardId: string | null) => void;
};

/** Sidebar bell with an unread badge; opening it marks everything read. */
export const NotificationBell = ({ onOpen }: NotificationBellProps) => {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadNotifications = () =>
    listNotifications().then(
      (data) => {
        setItems(data.items);
        setUnread(data.unread);
      },
      () => undefined // The badge is optional; errors show when the panel opens.
    );

  useEffect(() => {
    void loadNotifications();
  }, []);

  usePeriodicRefresh(() => void loadNotifications());

  useEffect(() => {
    if (!isOpen) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [isOpen]);

  const toggle = async () => {
    if (isOpen) {
      setIsOpen(false);
      return;
    }
    setIsOpen(true);
    setError(null);
    try {
      const data = await listNotifications();
      setItems(data.items);
      setUnread(0);
      if (data.unread > 0) {
        await markNotificationsRead();
      }
    } catch (cause) {
      setError(errorMessage(cause, "Unable to load notifications."));
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-expanded={isOpen}
        aria-label={unread ? `Notifications (${unread} unread)` : "Notifications"}
        className="relative rounded-lg p-2 text-white/70 transition hover:bg-white/10 hover:text-white"
      >
        <BellIcon className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-yellow px-1 text-[10px] font-bold text-navy">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {isOpen && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="animate-slide-up absolute left-0 top-full z-50 mt-2 w-80 overflow-hidden rounded-xl border border-stroke bg-surface text-ink shadow-lg"
        >
          <p className="border-b border-stroke px-4 py-3 text-sm font-semibold text-navy">Notifications</p>
          <div className="scrollbar-thin max-h-96 overflow-y-auto">
            {error && (
              <div className="p-3">
                <ErrorText>{error}</ErrorText>
              </div>
            )}
            {!error && items.length === 0 && (
              <p className="px-4 py-6 text-center text-sm text-muted">You&apos;re all caught up.</p>
            )}
            <ul>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onOpen(item.board_id, item.card_id);
                    }}
                    className={clsx(
                      "flex w-full gap-3 px-4 py-3 text-left text-sm transition hover:bg-surface-muted",
                      !item.read && "bg-blue/5"
                    )}
                  >
                    {item.actor ? (
                      <Avatar user={item.actor} size="sm" />
                    ) : (
                      <span className="h-6 w-6 shrink-0 rounded-full bg-column" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block">
                        <span className="font-semibold">{item.actor?.display_name ?? "Someone"}</span>{" "}
                        {item.message}
                      </span>
                      <span className="text-xs text-muted">{formatRelativeTime(item.created_at)}</span>
                    </span>
                    {!item.read && (
                      <span aria-label="Unread" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};

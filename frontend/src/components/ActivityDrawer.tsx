"use client";

import { useEffect, useState } from "react";
import { ActivityIcon, Avatar, Drawer, ErrorText } from "@/components/ui";
import * as api from "@/lib/api";
import { formatRelativeTime, type Activity } from "@/lib/kanban";

export const ActivityDrawer = ({ boardId, onClose }: { boardId: string; onClose: () => void }) => {
  const [items, setItems] = useState<Activity[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listActivity(boardId).then(setItems, (cause) =>
      setError(api.errorMessage(cause, "Unable to load activity."))
    );
  }, [boardId]);

  return (
    <Drawer title="Activity" icon={ActivityIcon} onClose={onClose}>
      <div className="scrollbar-thin flex-1 overflow-y-auto px-5 py-4">
        <ErrorText>{error}</ErrorText>
        {items === null && !error && <p className="text-sm text-muted">Loading activity...</p>}
        {items?.length === 0 && <p className="text-sm text-muted">No activity yet.</p>}
        <ol className="relative space-y-5">
          {items?.map((item) => (
            <li key={item.id} className="flex gap-3">
              {item.user ? (
                <Avatar user={item.user} size="sm" />
              ) : (
                <span className="h-6 w-6 shrink-0 rounded-full bg-column" />
              )}
              <div className="min-w-0 text-sm">
                <p className="text-ink">
                  <span className="font-semibold">{item.user?.display_name ?? "Someone"}</span>{" "}
                  {item.message}
                </p>
                <p className="text-xs text-muted">{formatRelativeTime(item.created_at)}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </Drawer>
  );
};

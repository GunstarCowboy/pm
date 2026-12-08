"use client";

import clsx from "clsx";
import { useEffect, useEffectEvent, useRef, type ReactNode, type SVGProps } from "react";
import type { Priority, User } from "@/lib/kanban";

// ---- Icons (24px stroke icons, decorative) ----

const icon = (path: ReactNode) => {
  const Icon = ({ className, ...props }: SVGProps<SVGSVGElement>) => (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={clsx("h-4 w-4 shrink-0", className)}
      {...props}
    >
      {path}
    </svg>
  );
  return Icon;
};

export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const CloseIcon = icon(<path d="M6 6l12 12M18 6 6 18" />);
export const TrashIcon = icon(<path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" />);
export const SearchIcon = icon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </>
);
export const ShareIcon = icon(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" />
  </>
);
export const SparkIcon = icon(
  <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />
);
export const ActivityIcon = icon(<path d="M3 12h4l3-8 4 16 3-8h4" />);
export const ChartIcon = icon(<path d="M4 20h16M7 16v-5m5 5V7m5 9v-8" />);
export const CalendarIcon = icon(
  <>
    <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </>
);
export const ChatIcon = icon(
  <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z" />
);
export const BoardIcon = icon(
  <>
    <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
    <path d="M9.5 4v16M15 4v10" />
  </>
);
export const LogoutIcon = icon(
  <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />
);
export const SettingsIcon = icon(
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
  </>
);
export const CheckIcon = icon(
  <>
    <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
    <path d="m8 12 3 3 5-6" />
  </>
);
export const ChevronLeftIcon = icon(<path d="m15 6-6 6 6 6" />);
export const ChevronRightIcon = icon(<path d="m9 6 6 6-6 6" />);
export const BellIcon = icon(
  <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9ZM10 19a2 2 0 0 0 4 0" />
);
export const MenuIcon = icon(<path d="M4 6h16M4 12h16M4 18h16" />);
export const SendIcon = icon(<path d="M5 12h14M13 6l6 6-6 6" />);
export const DotsIcon = icon(
  <>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </>
);

// ---- Avatar ----

const AVATAR_COLORS = ["#209dd7", "#753991", "#032147", "#0f766e", "#c2410c", "#be185d", "#4f46e5"];

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

const colorFor = (id: string) => {
  let hash = 0;
  for (const char of id) {
    hash = (hash * 31 + char.charCodeAt(0)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
};

export const Avatar = ({
  user,
  size = "md",
  className,
}: {
  user: User;
  size?: "sm" | "md" | "lg";
  className?: string;
}) => (
  <span
    title={user.display_name}
    className={clsx(
      "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white ring-2 ring-white",
      size === "sm" && "h-6 w-6 text-[10px]",
      size === "md" && "h-8 w-8 text-xs",
      size === "lg" && "h-10 w-10 text-sm",
      className
    )}
    style={{ backgroundColor: colorFor(user.id) }}
  >
    {initials(user.display_name)}
  </span>
);

// ---- Priority badge ----

export const PRIORITY_STYLES: Record<Priority, string> = {
  urgent: "bg-rose-50 text-rose-700 ring-rose-200",
  high: "bg-amber-50 text-amber-700 ring-amber-200",
  medium: "bg-sky-50 text-sky-700 ring-sky-200",
  low: "bg-slate-100 text-slate-600 ring-slate-200",
};

export const PriorityBadge = ({ priority }: { priority: Priority }) => (
  <span
    className={clsx(
      "inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold capitalize ring-1 ring-inset",
      PRIORITY_STYLES[priority]
    )}
  >
    {priority}
  </span>
);

// ---- Modal ----

type ModalProps = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: "md" | "lg";
};

/** Centered dialog with backdrop. Escape and backdrop clicks close it. */
export const Modal = ({ title, onClose, children, size = "md" }: ModalProps) => {
  const panelRef = useRef<HTMLDivElement>(null);

  const closeOnEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      onClose();
    }
  });

  // Runs once per open dialog: re-running it on every parent render would
  // move focus away from whatever field the user is typing in.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      previous?.focus?.();
    };
  }, []);

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#032147]/40 p-4 backdrop-blur-[2px] sm:items-center"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={clsx(
          "animate-slide-up my-8 w-full rounded-2xl bg-surface shadow-lg outline-none",
          size === "md" ? "max-w-md" : "max-w-3xl"
        )}
      >
        {children}
      </div>
    </div>
  );
};

export const ModalHeader = ({ title, onClose }: { title: string; onClose: () => void }) => (
  <div className="flex items-center justify-between border-b border-stroke px-5 py-4">
    <h2 className="text-base font-semibold text-navy">{title}</h2>
    <button type="button" onClick={onClose} className="btn-ghost !p-1.5" aria-label="Close">
      <CloseIcon />
    </button>
  </div>
);

// ---- Side drawer ----

export const Drawer = ({
  title,
  icon: Icon,
  onClose,
  children,
}: {
  title: string;
  icon: (props: SVGProps<SVGSVGElement>) => ReactNode;
  onClose: () => void;
  children: ReactNode;
}) => (
  <aside
    aria-label={title}
    className="animate-slide-in-right fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-stroke bg-surface shadow-lg"
  >
    <div className="flex items-center justify-between border-b border-stroke px-5 py-4">
      <h2 className="flex items-center gap-2 text-base font-semibold text-navy">
        <Icon className="h-5 w-5 text-blue" />
        {title}
      </h2>
      <button type="button" onClick={onClose} className="btn-ghost !p-1.5" aria-label={`Close ${title.toLowerCase()}`}>
        <CloseIcon />
      </button>
    </div>
    {children}
  </aside>
);

export const ErrorText = ({ children }: { children: ReactNode }) =>
  children ? (
    <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">
      {children}
    </p>
  ) : null;

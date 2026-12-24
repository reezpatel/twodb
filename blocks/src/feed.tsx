import * as React from "react";
import { cn } from "./utils";

/** What happened, one below the other. */
export function Feed({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul aria-label={label} data-slot="feed" className="flex flex-col gap-3">
      {children}
    </ul>
  );
}
export interface FeedItemProps {
  media?: React.ReactNode;
  /** Who did what. */
  title: React.ReactNode;
  time: string;
  actions?: React.ReactNode;
  /** `card` for what somebody wrote. */
  variant?: "line" | "card";
  children?: React.ReactNode;
}
export function FeedItem({ media, title, time, actions, variant = "line", children }: FeedItemProps) {
  return (
    <li data-slot="feed-item" className="flex gap-2.5 font-sans">
      <span className="flex w-7 shrink-0 justify-center pt-0.5">{media}</span>
      <div className={cn("min-w-0 flex-1", variant === "card" && "rounded-[8px] border border-outline bg-card px-3 py-2")}>
        <div className="flex min-h-6 items-center gap-2 text-xs text-ink-muted">
          <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
          <span className="shrink-0">{time}</span>
          {actions ? <span className="ml-auto flex shrink-0 items-center">{actions}</span> : null}
        </div>
        {children}
      </div>
    </li>
  );
}

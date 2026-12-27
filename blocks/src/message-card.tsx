import * as React from "react";
import { cn } from "./utils";

export interface MessageCardProps {
  media?: React.ReactNode;
  title: React.ReactNode;
  /** To whom, .. */
  about?: React.ReactNode;
  time: string;
  marks?: React.ReactNode;
  /** One line of it, while it is closed. */
  snippet?: string;
  open: boolean;
  onToggle?: () => void;
  /** Read by screen readers for the button that opens it. */
  label: string;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}

/** One mail of a conversation. Closed, it is a single line. */
export function MessageCard({ media, title, about, time, marks, snippet, open, onToggle, label, actions, children }: MessageCardProps) {
  return (
    <article data-slot="message-card" aria-label={label} className="typ-body rounded-[10px] border border-outline bg-card ">
      <div className="relative flex items-start gap-3 px-3 py-2.5 sm:px-4">
        {onToggle ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={open ? `Close ${label}` : `Open ${label}`}
            onClick={onToggle}
            className="absolute inset-0 rounded-[10px] outline-none hover:bg-ink/[0.03] focus-visible:outline-2 focus-visible:outline-ion-deep"
          />
        ) : null}
        {media ? <span role="presentation" className="pointer-events-none relative flex">{media}</span> : null}
        <div className="pointer-events-none relative min-w-0 flex-1">
          <div className="typ-body flex min-w-0 items-center gap-2 leading-5">
            <span className="typ-body-bold min-w-0 truncate ">{title}</span>
            <span className="typ-caption ml-auto flex shrink-0 items-center gap-1.5 [&_svg]:size-3.5">
              {marks}
              {time}
            </span>
          </div>
          <div className="typ-caption truncate leading-4 ">{open ? about : snippet}</div>
        </div>
        {open && actions ? <div className="relative flex shrink-0 items-center gap-0.5">{actions}</div> : null}
      </div>
      {open ? <div className={cn("flex flex-col gap-3 px-3 pb-3 sm:px-4 sm:pb-4")}>{children}</div> : null}
    </article>
  );
}

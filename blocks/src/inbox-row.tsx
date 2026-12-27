import * as React from "react";
import { Star } from "lucide-react";
import { Checkbox } from "./checkbox";
import { cn } from "./utils";

/** The height of a row in pixels, for `VirtualList`. */
export const INBOX_ROW_HEIGHT = 80;

export interface InboxRowProps {
  /** Who it is from. */
  title: string;
  /** What it is about. */
  subject?: string;
  snippet?: string;
  time: string;
  /** Behind the title, such as the number of messages. */
  count?: number;
  unread?: boolean;
  /** Open at the side. */
  active?: boolean;
  /** Where the keyboard is. */
  current?: boolean;
  onOpen: () => void;
  selected?: boolean;
  onSelect?: (selected: boolean, range: boolean) => void;
  starred?: boolean;
  onStar?: (on: boolean) => void;
  /** Shown instead of the box for selecting. */
  media?: React.ReactNode;
  /** Small icons before the time. */
  marks?: React.ReactNode;
  /** Labels. */
  tags?: React.ReactNode;
  /** A button at the end of the row, such as copying a code. */
  action?: React.ReactNode;
}

/** One conversation in a list of mails or messages. Opening it is one button over the whole row. */
export function InboxRow({ title, subject, snippet, time, count, unread, active, current, onOpen, selected, onSelect, starred, onStar, media, marks, tags, action }: InboxRowProps) {
  const name = `${unread ? "Unread: " : ""}${title}${subject ? `, ${subject}` : ""}`;
  return (
    <div
      data-slot="inbox-row"
      data-current={current || undefined}
      data-unread={unread || undefined}
      className={cn(
        "typ-body relative flex h-full items-start gap-2.5 overflow-hidden border-b border-outline px-3 py-2 transition-colors hover:bg-ink/[0.04]",
        unread ? "bg-elevation-3" : "bg-transparent",
        selected && "bg-ion-deep/10",
        active && "bg-ion-deep/15 hover:bg-ion-deep/15",
        current && "shadow-[inset_3px_0_0_0_var(--ion-deep)]",
      )}
    >
      <button
        type="button"
        aria-label={name}
        aria-current={active || undefined}
        onClick={onOpen}
        className="absolute inset-0 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]"
      />
      {onSelect ? (
        <span role="presentation" className="relative z-10 flex pt-0.5">
          <Checkbox
            checked={!!selected}
            aria-label={`Select ${title}${subject ? `, ${subject}` : ""}`}
            onClick={(e) => {
              e.preventDefault();
              onSelect(!selected, e.shiftKey);
            }}
          />
        </span>
      ) : media ? (
        <span role="presentation" className="pointer-events-none relative flex pt-0.5">{media}</span>
      ) : null}
      <span role="presentation" className="pointer-events-none relative flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="typ-body flex min-w-0 items-center gap-1.5 leading-5 ">
          {unread ? <span aria-hidden className="size-2 shrink-0 rounded-full bg-ion-deep" /> : null}
          <span className={cn("min-w-0 truncate", unread ? "typ-body-bold " : "typ-body ")}>{title}</span>
          {count && count > 1 ? <span className="typ-caption shrink-0 ">{count}</span> : null}
          <span className="typ-caption ml-auto flex shrink-0 items-center gap-1.5 [&_svg]:size-3.5">
            {marks}
            {time}
          </span>
        </span>
        <span className={cn("flex min-w-0 items-center gap-1.5", action ? "pr-28" : "pr-7")}>
          <span className={cn("typ-body truncate leading-5 ", unread && "typ-body-bold ")}>{subject ?? snippet}</span>
          {tags ? <span role="presentation" className="flex min-w-0 shrink-0 gap-1">{tags}</span> : null}
        </span>
        {subject !== undefined ? <span className="typ-caption truncate pr-7 leading-4 ">{snippet}</span> : null}
      </span>
      {action ? <span role="presentation" className="absolute right-2 bottom-2 z-10">{action}</span> : null}
      {onStar ? (
        <button
          type="button"
          aria-pressed={!!starred}
          aria-label={`${starred ? "Remove star from" : "Star"} ${title}${subject ? `, ${subject}` : ""}`}
          onClick={() => onStar(!starred)}
          className={cn(
            "absolute right-2 bottom-2 z-10 rounded-sm p-1 outline-none hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-ion-deep",
            starred ? "typ-warning" : "typ-hint opacity-60",
          )}
        >
          <Star className={cn("size-4", starred && "fill-current")} />
        </button>
      ) : null}
    </div>
  );
}

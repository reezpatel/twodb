import type * as React from "react";
import { cn } from "./utils";

export interface OpenRowProps {
  title: string;
  description?: React.ReactNode;
  media?: React.ReactNode;
  /** At the end of the first line. */
  time?: string;
  unread?: boolean;
  /** Open at the side. */
  active?: boolean;
  /** Buttons at the end. On a phone they are below if there is no room. */
  actions?: React.ReactNode;
  /** So much of the description is shown. */
  lines?: 1 | 2;
  onOpen: () => void;
}
/** An entry of `OpenRows` that opens something: one button over the whole row, and others on top of it. */
export function OpenRow({ title, description, media, time, unread, active, actions, lines = 1, onOpen }: OpenRowProps) {
  return (
    <li data-slot="open-row" data-unread={unread || undefined} className={cn("typ-body relative flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-outline px-3 py-2.5 hover:bg-ink/[0.04]", unread && "bg-elevation-3", active && "bg-ion-deep/[0.06] shadow-[inset_0_0_0_1px_var(--ion-deep)] hover:bg-ion-deep/[0.06]")}>
      <button type="button" aria-label={unread ? `New: ${title}` : title} aria-current={active || undefined} onClick={onOpen} className="absolute inset-0 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]" />
      {media ? <span role="presentation" className="pointer-events-none relative flex shrink-0 typ-hint [&_svg]:size-4">{media}</span> : null}
      <span role="presentation" className="pointer-events-none relative flex min-w-0 flex-1 basis-40 flex-col">
        <span role="presentation" className="flex items-baseline gap-2">
          <span className={cn("typ-body min-w-0 flex-1 truncate leading-5 ", unread && "typ-body-bold ")}>{title}</span>
          {time ? <span className="typ-caption shrink-0 ">{time}</span> : null}
        </span>
        {description ? <span className={cn("typ-caption  ", lines === 2 ? "line-clamp-2 leading-4 [overflow-wrap:anywhere]" : "truncate leading-5")}>{description}</span> : null}
      </span>
      {actions ? <span role="presentation" className="relative z-10 flex shrink-0 items-center gap-1.5">{actions}</span> : null}
    </li>
  );
}
export function OpenRows({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul aria-label={label} data-slot="open-rows">
      {children}
    </ul>
  );
}

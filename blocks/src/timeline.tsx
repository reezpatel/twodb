import * as React from "react";
import type { EventLook, GridDay } from "./calendar-grid";
import { safeColor } from "./colors";
import { cn } from "./utils";

export interface TimelineRow {
  id: string;
  /** Such as `TT-42`. */
  name?: string;
  title: string;
  color: string;
  look?: EventLook;
  /** The first and last day, as positions in `days`. Outside of them if it begins earlier or ends later. */
  from: number;
  to: number;
  /** Its days as words. */
  about: string;
}
export interface TimelineProps {
  label: string;
  days: GridDay[];
  /** The names of months or years above the days, and where they begin. */
  parts: { at: number; name: string }[];
  rows: TimelineRow[];
  /** Narrow ones show more time. */
  size?: "wide" | "narrow";
  onOpen: (id: string) => void;
}

const ROW = 34;

/** What happens at the same time: a bar for each, along the days. */
export function Timeline({ label, days, parts, rows, size = "wide", onOpen }: TimelineProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const width = size === "wide" ? 32 : 12;
  const today = days.findIndex((d) => d.today);
  const range = `${days[0]?.id} ${days.length} ${size}`;
  React.useLayoutEffect(() => {
    if (box.current) box.current.scrollLeft = Math.max(0, (today - 5) * width);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only for another range
  }, [range]);
  const all = days.length * width;
  const side = "sticky left-0 z-20 w-32 shrink-0 border-r border-outline bg-paper sm:w-56";
  return (
    <div ref={box} role="region" aria-label={label} tabIndex={0} data-slot="timeline" className="min-h-0 flex-1 overflow-auto font-sans outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]">
      <div className="relative min-h-full w-max min-w-full">
        <div aria-hidden className="sticky top-0 z-30 flex border-b border-outline bg-paper">
          <span className={side} />
          <span className="relative block h-12" style={{ width: all }}>
            {parts.map((p, i) => (
              <span key={p.at} className="absolute top-1 truncate pl-2 text-xs font-medium text-ink" style={{ left: p.at * width, width: ((parts[i + 1]?.at ?? days.length) - p.at) * width }}>
                {p.name}
              </span>
            ))}
            {days.map((d, i) =>
              size === "wide" || d.weekday ? (
                <span key={d.id} className={cn("absolute bottom-1 rounded-sm text-center text-[11px] leading-5", d.today ? "bg-ink text-paper" : "text-ink-muted")} style={{ left: i * width + 1, width: Math.max(width, 22) - 2 }}>
                  {d.number}
                </span>
              ) : null,
            )}
          </span>
        </div>
        <ul aria-label={label}>
          {rows.map((r) => {
            const [from, to] = [Math.max(r.from, 0), Math.min(r.to, days.length - 1)];
            const c = safeColor(r.color);
            return (
              <li key={r.id} className="flex border-b border-outline/60" style={{ height: ROW }}>
                <span className={cn(side, "flex items-center gap-2 px-3 text-[13px]")}>
                  <span className={cn("truncate", r.look === "declined" ? "text-ink-muted line-through" : "text-ink")}>{r.title}</span>
                </span>
                <span className="relative block" style={{ width: all }}>
                  <button
                    type="button"
                    data-slot="timeline-bar"
                    aria-label={`${r.name ? `${r.name} ` : ""}${r.title}, ${r.about}`}
                    title={`${r.title}, ${r.about}`}
                    onClick={() => onOpen(r.id)}
                    className={cn("absolute top-1.5 h-[22px] overflow-hidden px-1.5 text-left text-[11px] leading-[22px] text-ink outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ion-deep", r.from >= 0 && "rounded-l-[4px]", r.to < days.length && "rounded-r-[4px]")}
                    style={{ left: from * width + 1, width: Math.max((to - from + 1) * width - 2, 18), background: `color-mix(in oklab, ${c} ${r.look === "declined" ? 10 : 30}%, var(--paper))`, borderLeft: r.from >= 0 ? `3px solid ${c}` : undefined }}
                  >
                    <span className="block truncate">{(to - from + 1) * width > 60 ? r.name : ""}</span>
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
        {today >= 0 ? <span aria-hidden className="pointer-events-none absolute inset-y-0 z-10 ml-32 w-0.5 bg-destructive/60 sm:ml-56" style={{ left: (today + 0.5) * width }} /> : null}
      </div>
    </div>
  );
}

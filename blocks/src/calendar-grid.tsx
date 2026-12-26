import * as React from "react";
import { columns, lanes } from "./calendar-layout";
import { safeColor } from "./colors";
import { cn } from "./utils";

/** How an event looks. `tentative` and `declined` are drawn weaker. */
export type EventLook = "normal" | "tentative" | "declined";
interface Shown {
  id: string;
  title: string;
  color: string;
  look?: EventLook;
}
/** Within one day. Minutes since midnight. */
export interface TimedEvent extends Shown {
  day: number;
  start: number;
  end: number;
  time: string;
  place?: string;
}
/** Whole days: from the first to the last one, both included. */
export interface DayEvent extends Shown {
  from: number;
  to: number;
}
export interface GridDay {
  /** E.g. `2026-12-24`. */
  id: string;
  /** Read by screen readers, e.g. "Thursday, 24 December". */
  name: string;
  weekday: string;
  number: string;
  today?: boolean;
}

const HOUR = 48;

function look(color: string, l: EventLook = "normal"): React.CSSProperties {
  const c = safeColor(color);
  return {
    background: l === "normal" ? `color-mix(in oklab, ${c} 25%, var(--paper))` : `color-mix(in oklab, ${c} 8%, var(--paper))`,
    borderLeft: `3px solid ${c}`,
    ...(l === "tentative" ? { outline: `1px dashed ${c}`, outlineOffset: -1 } : {}),
    ...(l === "declined" ? { textDecoration: "line-through", opacity: 0.7 } : {}),
  };
}
const eventClass = "overflow-hidden rounded-[4px] text-left font-sans text-[11px] leading-[14px] text-ink outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ion-deep";

export interface TimeGridProps {
  days: GridDay[];
  timed: TimedEvent[];
  whole: DayEvent[];
  /** Names of the 24 hours. */
  hours: string[];
  now?: { day: number; minute: number };
  onOpen: (id: string) => void;
  /** An empty place was clicked. */
  onNew: (day: number, minute: number) => void;
  onDay?: (day: number) => void;
}

/** One or several days with their hours. */
export function TimeGrid({ days, timed, whole, hours, now, onOpen, onNew, onDay }: TimeGridProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const range = `${days[0]?.id} ${days.length}`;
  // Start in the morning, or a little before now.
  React.useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = Math.max(0, Math.min(now ? now.minute / 60 - 2 : 7, 14)) * HOUR;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only for another range
  }, [range]);
  const lane = lanes(whole);
  const grid = { gridTemplateColumns: `52px repeat(${days.length}, minmax(0, 1fr))` };
  return (
    <div data-slot="time-grid" className="flex min-h-0 flex-1 flex-col font-sans">
      <div className="grid shrink-0 border-b border-outline [scrollbar-gutter:stable] overflow-y-auto" style={grid}>
        <span />
        {days.map((d, i) => (
          <button
            key={d.id}
            type="button"
            aria-label={d.name}
            aria-current={d.today ? "date" : undefined}
            onClick={() => onDay?.(i)}
            className="flex flex-col items-center gap-0.5 py-1.5 outline-none hover:bg-ink/[0.04] focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]"
          >
            <span className="text-[11px] text-ink-muted">{d.weekday}</span>
            <span className={cn("flex size-7 items-center justify-center rounded-full text-sm text-ink", d.today && "bg-ink text-paper")}>{d.number}</span>
          </button>
        ))}
      </div>
      {whole.length ? (
        <div className="grid max-h-28 shrink-0 gap-y-0.5 overflow-y-auto border-b border-outline py-1 [scrollbar-gutter:stable]" style={grid}>
          <span className="pr-2 text-right text-[10px] leading-5 text-ink-muted" style={{ gridColumn: 1, gridRow: 1 }}>
            All day
          </span>
          {whole.map((e, i) => (
            <button key={e.id} type="button" onClick={() => onOpen(e.id)} className={cn(eventClass, "mx-0.5 h-5 px-1")} style={{ ...look(e.color, e.look), gridRow: lane[i]! + 1, gridColumn: `${e.from + 2} / ${e.to + 3}` }}>
              <span className="block truncate">{e.title}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div ref={box} data-slot="time-grid-hours" className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="relative grid" style={{ ...grid, height: 24 * HOUR }}>
          <div aria-hidden className="relative">
            {hours.map((h, i) => (i ? <span key={h} className="absolute right-2 -translate-y-1/2 text-[10px] text-ink-muted" style={{ top: i * HOUR }}>{h}</span> : null))}
          </div>
          {days.map((d, i) => (
            <Day key={d.id} day={d} events={timed.filter((e) => e.day === i)} now={now?.day === i ? now.minute : undefined} onOpen={onOpen} onNew={(m) => onNew(i, m)} />
          ))}
        </div>
      </div>
    </div>
  );
}

function Day({ day, events, now, onOpen, onNew }: { day: GridDay; events: TimedEvent[]; now?: number; onOpen: (id: string) => void; onNew: (minute: number) => void }) {
  // A short event is still high enough to be read.
  const place = columns(events.map((e) => ({ start: e.start, end: Math.max(e.end, e.start + 25) })));
  return (
    <div
      role="group"
      aria-label={day.name}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
        onNew(Math.floor((y / HOUR) * 2) * 30);
      }}
      className="relative border-l border-outline"
      style={{ backgroundImage: "linear-gradient(var(--outline) 1px, transparent 1px)", backgroundSize: `100% ${HOUR}px` }}
    >
      {events.map((e, i) => {
        const { column, of } = place[i]!;
        const height = Math.max(((Math.min(e.end, 1440) - e.start) / 60) * HOUR - 2, 18);
        return (
          <button
            key={e.id}
            type="button"
            aria-label={`${e.time} ${e.title}`}
            onClick={() => onOpen(e.id)}
            className={cn(eventClass, "absolute px-1 py-0.5")}
            style={{ ...look(e.color, e.look), top: (e.start / 60) * HOUR + 1, height, left: `calc(${(column / of) * 100}% + 1px)`, width: `calc(${100 / of}% - 3px)` }}
          >
            <span className="block truncate font-medium">{e.title}</span>
            {height > 32 ? <span className="block truncate text-ink/85">{e.time}</span> : null}
            {height > 48 && e.place ? <span className="block truncate text-ink/85">{e.place}</span> : null}
          </button>
        );
      })}
      {now !== undefined ? <span aria-hidden className="pointer-events-none absolute inset-x-0 h-0.5 bg-destructive" style={{ top: (now / 60) * HOUR }} /> : null}
    </div>
  );
}

export interface MonthDay extends GridDay {
  /** Not of this month. */
  outside?: boolean;
  events: (Shown & { time?: string })[];
}
export interface MonthGridProps {
  /** Whole weeks. */
  days: MonthDay[];
  onOpen: (id: string) => void;
  onDay: (day: number) => void;
  /** What one and several entries are called. */
  nouns?: [string, string];
}

/** A month. On a phone each day has marks; tapping it opens the day. */
export function MonthGrid({ days, onOpen, onDay, nouns = ["event", "events"] }: MonthGridProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const [fits, setFits] = React.useState(3);
  const weeks = days.length / 7;
  React.useLayoutEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) => setFits(Math.max(1, Math.floor((e!.contentRect.height / weeks - 34) / 20))));
    o.observe(box.current);
    return () => o.disconnect();
  }, [weeks]);
  return (
    <div data-slot="month-grid" className="flex min-h-0 flex-1 flex-col font-sans">
      <div aria-hidden className="grid shrink-0 grid-cols-7 border-b border-outline">
        {days.slice(0, 7).map((d) => (
          <span key={d.id} className="py-1 text-center text-[11px] text-ink-muted">
            {d.weekday}
          </span>
        ))}
      </div>
      <div ref={box} className="grid min-h-0 flex-1 grid-cols-7" style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}>
        {days.map((d, i) => {
          const all = d.events.length;
          const some = all > fits ? d.events.slice(0, Math.max(0, fits - 1)) : d.events;
          return (
            <div key={d.id} data-day={d.id} role="group" aria-label={d.name} className={cn("relative flex min-w-0 flex-col gap-0.5 overflow-hidden border-b border-outline p-0.5", i % 7 && "border-l", d.outside && "bg-ink/[0.03]")}>
              <button
                type="button"
                aria-label={`${d.name}, ${all} ${all === 1 ? nouns[0] : nouns[1]}`}
                aria-current={d.today ? "date" : undefined}
                onClick={() => onDay(i)}
                className="absolute inset-0 outline-none hover:bg-ink/[0.03] focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]"
              />
              <span className={cn("pointer-events-none relative mx-auto flex size-6 shrink-0 items-center justify-center rounded-full text-xs", d.today ? "bg-ink text-paper" : d.outside ? "text-ink-muted" : "text-ink")}>{d.number}</span>
              <span className="pointer-events-none relative flex justify-center gap-0.5 sm:hidden">
                {d.events.slice(0, 4).map((e) => (
                  <span key={e.id} className="size-1.5 rounded-full" style={{ background: safeColor(e.color) }} />
                ))}
              </span>
              <span className="relative hidden flex-col gap-0.5 sm:flex">
                {some.map((e) => (
                  <button key={e.id} data-event={e.id} type="button" onClick={() => onOpen(e.id)} className={cn(eventClass, "h-[18px] px-1")} style={look(e.color, e.look)}>
                    <span className="block truncate">
                      {e.time ? <span className="text-ink/85">{e.time} </span> : null}
                      {e.title}
                    </span>
                  </button>
                ))}
                {some.length < all ? <span className="pointer-events-none px-1 text-[11px] leading-4 text-ink-muted">{all - some.length} more</span> : null}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface AgendaDay {
  id: string;
  name: string;
  today?: boolean;
  events: (Shown & { time: string; place?: string })[];
}
/** The days with something in them, one below the other. */
export function Agenda({ days, onOpen }: { days: AgendaDay[]; onOpen: (id: string) => void }) {
  return (
    <div data-slot="agenda" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 font-sans">
      {days.map((d) => (
        <section key={d.id} aria-label={d.name} className="mx-auto flex w-full max-w-3xl flex-col gap-1.5">
          <h3 className={cn("text-[13px] font-semibold", d.today ? "text-ion-deep" : "text-ink")}>{d.name}</h3>
          {d.events.map((e) => (
            <button key={e.id} type="button" onClick={() => onOpen(e.id)} className={cn(eventClass, "flex items-baseline gap-3 px-3 py-2 text-[13px] leading-5")} style={look(e.color, e.look)}>
              <span className="w-28 shrink-0 text-xs text-ink/85">{e.time}</span>
              <span className="min-w-0 flex-1 truncate">{e.title}</span>
              {e.place ? <span className="hidden max-w-40 truncate text-xs text-ink/85 sm:block">{e.place}</span> : null}
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

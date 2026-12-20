import { cn } from "../../../lib/utils";
import { Text } from "../../ui/text/text";
import { ENGAGE_NOW, WEEKDAYS, dateKey, monthGrid, sameDay, toDate } from "../engage-format";
import { toneDot } from "../engage-tone";
import type { EngageCalendar, EngageEvent } from "../engage-types";
import { EventPill } from "./event-pill";

export interface MonthGridProps {
  year: number;
  month: number;
  events: EngageEvent[];
  calendars: EngageCalendar[];
  selectedDate?: string;
  /** Dots instead of labelled pills (phone). */
  density?: "pills" | "dots";
  maxPerDay?: number;
  onSelectDate?: (key: string) => void;
  onSelectEvent?: (id: string) => void;
}

function eventsOn(events: EngageEvent[], key: string) {
  return events.filter((e) => {
    const s = dateKey(toDate(e.start));
    const en = dateKey(toDate(e.end));
    return key >= s && key <= (e.allDay ? en : s);
  });
}

/** Six-week month overview. */
export function MonthGrid({ year, month, events, calendars, selectedDate, density = "pills", maxPerDay = 3, onSelectDate, onSelectEvent }: MonthGridProps) {
  const visible = events.filter((e) => calendars.find((c) => c.id === e.calendarId)?.visible !== false);
  const days = monthGrid(year, month);
  return (
    <div data-slot="month-grid" className="flex h-full min-h-0 flex-col">
      <div className="grid grid-cols-7 border-b border-outline">
        {WEEKDAYS.map((d) => <Text key={d} variant="label" align="center" className="py-1.5">{density === "dots" ? d[0] : d}</Text>)}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {days.map((d) => {
          const key = dateKey(d);
          const list = eventsOn(visible, key);
          const today = sameDay(d, ENGAGE_NOW);
          const selected = selectedDate === key;
          return (
            <div key={key} role="button" tabIndex={0} aria-label={key} aria-pressed={selected} onClick={() => onSelectDate?.(key)} onKeyDown={(e) => e.key === "Enter" && onSelectDate?.(key)} className={cn("flex min-h-0 flex-col gap-0.5 overflow-hidden border-r border-b border-outline p-1 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep", d.getMonth() !== month && "bg-stone/40", selected && "bg-stone")}>
              <span className={cn("mx-auto flex size-6 items-center justify-center rounded-full text-xs", today ? "bg-ink font-semibold text-paper" : d.getMonth() === month ? "text-ink" : "text-ink-muted")}>{d.getDate()}</span>
              {density === "dots" ? (
                <span className="flex flex-wrap justify-center gap-0.5">
                  {list.slice(0, 4).map((e) => <span key={e.id} className={cn("size-1.5 rounded-full", toneDot[calendars.find((c) => c.id === e.calendarId)?.tone ?? "neutral"])} />)}
                </span>
              ) : (
                <>
                  {list.slice(0, maxPerDay).map((e) => <EventPill key={e.id} event={e} size="xs" tone={calendars.find((c) => c.id === e.calendarId)?.tone} onSelect={onSelectEvent} />)}
                  {list.length > maxPerDay ? <Text variant="tiny" className="px-1">+{list.length - maxPerDay} more</Text> : null}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

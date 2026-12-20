import { cn } from "../../../lib/utils";
import { Text } from "../../ui/text/text";
import { ENGAGE_NOW, WEEKDAYS, addDays, dateKey, sameDay, startOfWeek, toDate } from "../engage-format";
import type { EngageCalendar, EngageEvent } from "../engage-types";
import { EventPill } from "./event-pill";

const HOUR_PX = 48;
const START_HOUR = 7;
const END_HOUR = 20;

export interface TimeGridProps {
  /** Any date in the week (week mode) or the day itself (day mode). */
  date: string;
  mode: "week" | "day";
  events: EngageEvent[];
  calendars: EngageCalendar[];
  onSelectEvent?: (id: string) => void;
  onSelectDate?: (key: string) => void;
}

/** Week or day view with an hour axis and a now-line. */
export function TimeGrid({ date, mode, events, calendars, onSelectEvent, onSelectDate }: TimeGridProps) {
  const base = toDate(date);
  const days = mode === "day" ? [base] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(base), i));
  const visible = events.filter((e) => calendars.find((c) => c.id === e.calendarId)?.visible !== false);
  const hours = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);
  const toneOf = (id: string) => calendars.find((c) => c.id === id)?.tone;
  const cols = `3rem repeat(${days.length}, minmax(0, 1fr))`;
  return (
    <div data-slot="time-grid" className="flex h-full min-h-0 flex-col">
      <div className="grid border-b border-outline" style={{ gridTemplateColumns: cols }}>
        <span />
        {days.map((d) => (
          <button key={dateKey(d)} type="button" onClick={() => onSelectDate?.(dateKey(d))} className="py-1.5 text-center outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep">
            <Text variant="label">{WEEKDAYS[d.getDay()]}</Text>
            <span className={cn("mx-auto flex size-7 items-center justify-center rounded-full font-sans text-sm", sameDay(d, ENGAGE_NOW) ? "bg-ink font-semibold text-paper" : "text-ink")}>{d.getDate()}</span>
          </button>
        ))}
      </div>
      <div className="grid border-b border-outline" style={{ gridTemplateColumns: cols }}>
        <Text variant="tiny" className="py-1 pr-1 text-right">all-day</Text>
        {days.map((d) => (
          <div key={dateKey(d)} className="flex min-w-0 flex-col gap-0.5 border-l border-outline p-0.5">
            {visible.filter((e) => e.allDay && dateKey(d) >= e.start.slice(0, 10) && dateKey(d) <= e.end.slice(0, 10)).map((e) => <EventPill key={e.id} event={e} tone={toneOf(e.calendarId)} onSelect={onSelectEvent} />)}
          </div>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative grid" style={{ gridTemplateColumns: cols, height: hours.length * HOUR_PX }}>
          <div>
            {hours.map((h) => <Text key={h} variant="tiny" className="pr-1 text-right" style={{ height: HOUR_PX }}>{String(h).padStart(2, "0")}:00</Text>)}
          </div>
          {days.map((d) => {
            const key = dateKey(d);
            const list = visible.filter((e) => !e.allDay && e.start.slice(0, 10) === key);
            return (
              <div key={key} className="relative border-l border-outline" style={{ backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR_PX - 1}px, var(--outline) ${HOUR_PX - 1}px, var(--outline) ${HOUR_PX}px)` }}>
                {list.map((e) => {
                  const s = toDate(e.start);
                  const en = toDate(e.end);
                  const top = (s.getHours() + s.getMinutes() / 60 - START_HOUR) * HOUR_PX;
                  const height = Math.max(20, ((en.getTime() - s.getTime()) / 3600000) * HOUR_PX - 2);
                  return <div key={e.id} className="absolute inset-x-0.5" style={{ top, height }}><EventPill event={e} tone={toneOf(e.calendarId)} size="md" showTime className="h-full whitespace-normal" onSelect={onSelectEvent} /></div>;
                })}
                {sameDay(d, ENGAGE_NOW) ? <span aria-hidden className="absolute inset-x-0 z-10 h-0.5 bg-destructive" style={{ top: (ENGAGE_NOW.getHours() + ENGAGE_NOW.getMinutes() / 60 - START_HOUR) * HOUR_PX }} /> : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "../src/button";
import { IconButton } from "../src/icon-button";
import { cn } from "../src/utils";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "./dropdown-menu";

export interface CalendarAgendaCalendar { id: string; name: string; /** Blocks color token, e.g. var(--ion-deep). */ color?: string }
export interface CalendarAgendaEvent { id: string | number; title: string; /** Local day as YYYY-MM-DD. */ day: string; /** Display time, such as 09:30. */ time: string; calendar: string }
export type CalendarAgendaView = "day" | "week";

export interface CalendarAgendaProps extends Omit<React.ComponentProps<"section">, "title"> {
  events: CalendarAgendaEvent[];
  calendars: CalendarAgendaCalendar[];
  /** Monday of the initially shown week. */
  weekStart: string | Date;
  title?: React.ReactNode;
  enabledCalendars?: string[];
  defaultEnabledCalendars?: string[];
  onEnabledCalendarsChange?: (ids: string[]) => void;
  view?: CalendarAgendaView;
  defaultView?: CalendarAgendaView;
  onViewChange?: (view: CalendarAgendaView) => void;
  showWeekend?: boolean;
  defaultShowWeekend?: boolean;
  onShowWeekendChange?: (show: boolean) => void;
  weekOffset?: number;
  defaultWeekOffset?: number;
  onWeekOffsetChange?: (offset: number) => void;
  onAddEvent?: (kind: "focus" | "one-on-one", day: string) => void;
  onUndo?: () => void;
  undoDisabled?: boolean;
  onEventOpen?: (event: CalendarAgendaEvent) => void;
  locale?: string;
  emptyText?: React.ReactNode;
}

export function calendarAgendaDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function agendaDate(value: string | Date): Date {
  if (value instanceof Date) return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}
function addDays(date: Date, count: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
}

/** Filterable events over one day or a work week, with week navigation. */
export function CalendarAgenda({ events, calendars, weekStart, title = "Calendar", enabledCalendars, defaultEnabledCalendars, onEnabledCalendarsChange, view, defaultView = "week", onViewChange, showWeekend, defaultShowWeekend = false, onShowWeekendChange, weekOffset, defaultWeekOffset = 0, onWeekOffsetChange, onAddEvent, onUndo, undoDisabled = false, onEventOpen, locale = "en-US", emptyText = "Nothing scheduled", className, ...props }: CalendarAgendaProps) {
  const [innerEnabled, setInnerEnabled] = React.useState(defaultEnabledCalendars ?? calendars.map((calendar) => calendar.id));
  const [innerView, setInnerView] = React.useState(defaultView);
  const [innerWeekend, setInnerWeekend] = React.useState(defaultShowWeekend);
  const [innerOffset, setInnerOffset] = React.useState(defaultWeekOffset);
  const enabled = enabledCalendars ?? innerEnabled;
  const currentView = view ?? innerView;
  const weekend = showWeekend ?? innerWeekend;
  const offset = weekOffset ?? innerOffset;
  const start = addDays(agendaDate(weekStart), offset * 7);
  const dayCount = currentView === "day" ? 1 : weekend ? 7 : 5;
  const shownDays = Array.from({ length: dayCount }, (_, index) => addDays(start, index));
  const end = shownDays[shownDays.length - 1] ?? start;
  const headingId = React.useId();
  const colorFor = (id: string) => calendars.find((calendar) => calendar.id === id)?.color ?? "var(--ink-muted)";
  const setEnabled = (id: string, checked: boolean) => {
    const next = checked ? [...new Set([...enabled, id])] : enabled.filter((calendar) => calendar !== id);
    if (enabledCalendars === undefined) setInnerEnabled(next);
    onEnabledCalendarsChange?.(next);
  };
  const setView = (next: CalendarAgendaView) => { if (view === undefined) setInnerView(next); onViewChange?.(next); };
  const setWeekend = (next: boolean) => { if (showWeekend === undefined) setInnerWeekend(next); onShowWeekendChange?.(next); };
  const setOffset = (next: number) => { if (weekOffset === undefined) setInnerOffset(next); onWeekOffsetChange?.(next); };
  const shortDate = (date: Date) => date.toLocaleDateString(locale, { month: "short", day: "numeric" });
  const range = currentView === "day" ? start.toLocaleDateString(locale, { weekday: "long", month: "short", day: "numeric" }) : `${shortDate(start)} – ${shortDate(end)}`;

  return <section aria-labelledby={headingId} data-slot="calendar-agenda" className={cn("w-full max-w-md overflow-hidden rounded-[10px] border border-outline bg-card", className)} {...props}>
    <div className="flex items-center justify-between gap-2 border-b border-outline px-3 py-2">
      <div role="group" aria-label="Calendar options" className="flex items-center gap-0.5">
        <DropdownMenu><DropdownMenuTrigger asChild><Button data-calendar-trigger="event" size="xs" variant="ghost">Event</Button></DropdownMenuTrigger><DropdownMenuContent>
          <DropdownMenuItem disabled={!onAddEvent} onSelect={() => onAddEvent?.("focus", calendarAgendaDayKey(start))}>New focus block<DropdownMenuShortcut>⌘E</DropdownMenuShortcut></DropdownMenuItem>
          <DropdownMenuItem disabled={!onAddEvent} onSelect={() => onAddEvent?.("one-on-one", calendarAgendaDayKey(start))}>Schedule 1:1</DropdownMenuItem>
          {onUndo ? <><DropdownMenuSeparator /><DropdownMenuItem disabled={undoDisabled} onSelect={onUndo}>Undo added events</DropdownMenuItem></> : null}
        </DropdownMenuContent></DropdownMenu>
        <DropdownMenu><DropdownMenuTrigger asChild><Button data-calendar-trigger="calendars" size="xs" variant="ghost">Calendars</Button></DropdownMenuTrigger><DropdownMenuContent className="min-w-44"><DropdownMenuLabel>Show on grid</DropdownMenuLabel>{calendars.map((calendar) => <DropdownMenuCheckboxItem key={calendar.id} checked={enabled.includes(calendar.id)} onCheckedChange={(checked) => setEnabled(calendar.id, checked === true)}><span aria-hidden className="size-2 rounded-full" style={{ background: colorFor(calendar.id) }} />{calendar.name}</DropdownMenuCheckboxItem>)}</DropdownMenuContent></DropdownMenu>
        <DropdownMenu><DropdownMenuTrigger asChild><Button data-calendar-trigger="view" size="xs" variant="ghost">View</Button></DropdownMenuTrigger><DropdownMenuContent>
          <DropdownMenuRadioGroup value={currentView} onValueChange={(next) => setView(next as CalendarAgendaView)}><DropdownMenuRadioItem value="day">Day<DropdownMenuShortcut>D</DropdownMenuShortcut></DropdownMenuRadioItem><DropdownMenuRadioItem value="week">Work week<DropdownMenuShortcut>W</DropdownMenuShortcut></DropdownMenuRadioItem></DropdownMenuRadioGroup>
          <DropdownMenuSeparator /><DropdownMenuCheckboxItem checked={weekend} onCheckedChange={(checked) => setWeekend(checked === true)}>Include weekends</DropdownMenuCheckboxItem>
        </DropdownMenuContent></DropdownMenu>
      </div>
      <div className="flex items-center"><IconButton label="Previous week" size="sm" onClick={() => setOffset(offset - 1)}><ChevronLeft /></IconButton><IconButton label="Next week" size="sm" onClick={() => setOffset(offset + 1)}><ChevronRight /></IconButton></div>
    </div>
    <h3 id={headingId} className="typ-heading-5 px-4 pt-3">{title}<span className="sr-only"> agenda</span></h3>
    <p className="typ-caption px-4 pt-0.5">{range}</p>
    <div className="flex flex-col gap-4 p-4">
      {shownDays.map((date) => {
        const day = calendarAgendaDayKey(date);
        const dayEvents = events.filter((event) => event.day === day && enabled.includes(event.calendar)).sort((a, b) => a.time.localeCompare(b.time));
        return <div key={day} data-agenda-day={day} className="grid gap-1.5 sm:grid-cols-[3.5rem_1fr] sm:gap-3">
          <p className="typ-caption-strong sm:pt-1.5">{date.toLocaleDateString(locale, { weekday: "short" })} {date.getDate()}</p>
          {dayEvents.length ? <ul className="flex flex-col gap-1.5">{dayEvents.map((event) => <li key={event.id} className="flex items-center gap-2.5 rounded-md bg-elevation-3 px-2.5 py-1.5">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: colorFor(event.calendar) }} />
            {onEventOpen ? <button type="button" className="typ-body min-w-0 flex-1 truncate rounded-sm text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => onEventOpen(event)}>{event.title}</button> : <span className="typ-body min-w-0 flex-1 truncate">{event.title}</span>}
            <time className="typ-caption tabular-nums">{event.time}</time>
          </li>)}</ul> : <p className="typ-body-muted rounded-md border border-dashed border-outline px-2.5 py-1.5">{emptyText}</p>}
        </div>;
      })}
    </div>
    <span className="sr-only" aria-live="polite">{range}. {events.filter((event) => shownDays.some((date) => calendarAgendaDayKey(date) === event.day) && enabled.includes(event.calendar)).length} events.</span>
  </section>;
}


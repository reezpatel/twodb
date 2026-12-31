import { addDays, addMonths, DAY, type Day, dayAt, daysBetween, dayUtc, firstWeekday, isDay, Loaded, startOfWeek, useKeys, wall } from "@twodb/app-kit";
import { Agenda, Button, ButtonGroup, EmptyState, IconButton, MonthGrid, Spacer, Text, TimeGrid, Toolbar, useLargeViewport, type GridDay } from "@twodb/blocks";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import type { Occurrence } from "../api/engage.ts";
import { useEngage } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { useGo } from "../parts/nav.tsx";
import { PartWarnings } from "../settings/connect.tsx";
import { daysOf, idOf, isView, lookOf, myCalendars, place, type View } from "./data.ts";
import { DeleteEvent, EditEvent, EventDetails, nextHour, type NewEvent } from "./EventDialog.tsx";

const VIEWS: [View, string][] = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["list", "List"]];
type Open = { kind: "see" | "edit" | "delete"; of: Occurrence } | { kind: "new"; at: NewEvent };

/** The first day that is shown, and how many. */
function range(view: View, date: Day, first: number): [Day, number] {
  if (view === "day") return [date, 1];
  if (view === "week") return [startOfWeek(date, first), 7];
  if (view === "list") return [date, 60];
  const begin = startOfWeek(date.slice(0, 8) + "01", first);
  const end = addMonths(date.slice(0, 8) + "01", 1);
  return [begin, Math.ceil(daysBetween(begin, end) / 7) * 7];
}

export function CalendarPage() {
  const { start, me, zone, show, mine } = useEngage();
  const params = useParams();
  const large = useLargeViewport();
  const go = useGo();
  const [open, setOpen] = useState<Open>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const today = dayAt(now, zone);
  const view: View = isView(params.view) ? params.view : large ? "week" : "day";
  const date = params.date && isDay(params.date) ? params.date : today;
  const [first, count] = range(view, date, firstWeekday(start.preference?.week_starts));

  // A day more on both sides, as days begin at another time elsewhere.
  const events = useRead("calendar", "engage.event.list", { from: dayUtc(first) - DAY, until: dayUtc(first) + (count + 1) * DAY, calendars: [] });
  const calendars = useMemo(() => new Map(myCalendars(start.calendars, start.calendar_views, me.user).map((c) => [c.calendar.id as string, c])), [start, me]);
  const shown = useMemo(() => (events.data ?? []).filter((o) => calendars.get(o.event.calendar_id)?.shown), [events.data, calendars]);

  const to = (v: View, d: Day) => go(`/calendar/${v}/${d}`);
  const step = (n: number) => to(view, view === "month" ? addMonths(date, n) : addDays(date, n * (view === "week" ? 7 : view === "list" ? 30 : 1)));
  const create = () => setOpen({ kind: "new", at: { day: date, time: nextHour(zone) } });
  useKeys({ d: () => to("day", date), w: () => to("week", date), m: () => to("month", date), l: () => to("list", date), t: () => to(view, today), n: () => step(1), p: () => step(-1), ArrowRight: () => step(1), ArrowLeft: () => step(-1) }, !open);

  const see = (id: string) => {
    const of = shown.find((o) => idOf(o) === id);
    if (of) setOpen({ kind: "see", of });
  };
  const days: GridDay[] = Array.from({ length: count }, (_, i) => {
    const d = addDays(first, i);
    return { id: d, name: show.day(d), weekday: show.weekday(d), number: String(Number(d.slice(8))), today: d === today };
  });
  const base = (o: Occurrence) => ({ id: idOf(o), title: o.event.title || "Without a title", color: calendars.get(o.event.calendar_id)!.color, look: lookOf(o.event, mine), place: o.event.location });
  const time = (o: Occurrence) => (o.event.all_day ? "Whole day" : `${show.time(o.starts_at)} – ${show.time(o.ends_at)}`);
  const title = view === "month" ? show.month(date) : view === "day" ? show.day(date) : view === "list" ? `From ${show.shortDay(date)}` : `${show.shortDay(first)} – ${show.shortDay(addDays(first, 6))}`;

  const grid = () => {
    if (view === "month") {
      const month = days.map((d) => ({ ...d, outside: d.id.slice(0, 7) !== date.slice(0, 7), events: [] as (ReturnType<typeof base> & { time?: string })[] }));
      for (const o of shown) {
        const [a, b] = daysOf(o, zone).map((d) => daysBetween(first, d)) as [number, number];
        for (let i = Math.max(0, a); i <= Math.min(count - 1, b); i++) month[i]!.events.push({ ...base(o), time: o.event.all_day || i > a ? undefined : show.time(o.starts_at) });
      }
      return <MonthGrid days={month} onOpen={see} onDay={(i) => to("day", days[i]!.id)} />;
    }
    if (view === "list") {
      const list = days
        .map((d, i) => ({ ...d, events: shown.filter((o) => { const [a, b] = daysOf(o, zone).map((x) => daysBetween(first, x)) as [number, number]; return a <= i && i <= b; }).map((o) => ({ ...base(o), time: time(o) })) }))
        .filter((d) => d.events.length);
      return list.length ? <Agenda days={list} onOpen={see} /> : <EmptyState size="fill" icon={<CalendarDays />} title="Nothing in these 60 days" />;
    }
    const placed = shown.map((o) => ({ o, at: place(o, zone, first, count) }));
    const w = wall(now, zone);
    const day = daysBetween(first, today);
    return (
      <TimeGrid
        days={days}
        hours={Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`)}
        whole={placed.flatMap(({ o, at }) => (at.whole ? [{ ...base(o), ...at.whole }] : []))}
        timed={placed.flatMap(({ o, at }) => at.parts.map((p) => ({ ...base(o), ...p, time: time(o) })))}
        now={day >= 0 && day < count ? { day, minute: w.hour * 60 + w.minute } : undefined}
        onOpen={see}
        onNew={(i, minute) => setOpen({ kind: "new", at: { day: days[i]!.id, time: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}` } })}
        onDay={(i) => to("day", days[i]!.id)}
      />
    );
  };

  return (
    <>
      <Toolbar label="Calendar" wrap>
        <IconButton size="lg" label="Earlier" onClick={() => step(-1)}>
          <ChevronLeft />
        </IconButton>
        <IconButton size="lg" label="Later" onClick={() => step(1)}>
          <ChevronRight />
        </IconButton>
        <Button size="sm" variant="secondary" onClick={() => to(view, today)}>
          Today
        </Button>
        <Text as="h1" variant="heading" truncate>
          {title}
        </Text>
        <Spacer />
        <ButtonGroup aria-label="View">
          {VIEWS.map(([v, label]) => (
            <Button key={v} size="sm" variant="secondary" active={v === view} aria-pressed={v === view} onClick={() => to(v, date)}>
              {label}
            </Button>
          ))}
        </ButtonGroup>
        <Button size="sm" onClick={create}>
          <Plus /> Event
        </Button>
      </Toolbar>
      <PartWarnings accounts={start.accounts} part="calendars" />
      <Loaded of={events}>{grid}</Loaded>
      {open?.kind === "see" ? <EventDetails of={events.data?.find((o) => idOf(o) === idOf(open.of)) ?? open.of} onEdit={() => setOpen({ kind: "edit", of: open.of })} onDelete={() => setOpen({ kind: "delete", of: open.of })} onClose={() => setOpen(undefined)} /> : null}
      {open?.kind === "edit" ? <EditEvent of={open.of} onClose={() => setOpen(undefined)} /> : null}
      {open?.kind === "new" ? <EditEvent start={open.at} onClose={() => setOpen(undefined)} /> : null}
      {open?.kind === "delete" ? <DeleteEvent of={open.of} onClose={() => setOpen(undefined)} /> : null}
    </>
  );
}

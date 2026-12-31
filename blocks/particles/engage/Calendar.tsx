import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Agenda, Button, ButtonGroup, EmptyState, IconButton, MonthGrid, Spacer, Text, TimeGrid, Toolbar } from "../../src";
import { timedEvents, week, wholeEvents } from "./mock";
import { Loaded, Notice, root } from "./Shell";
import type { ScreenProps } from "./types";

export function CalendarPage({ page, state, go, setQuery }: ScreenProps) {
  const view = page.split("/")[3] || "week";
  const days = week.map((d) => view === "day" ? { ...week[3]!, today: true } : d);
  const shown = timedEvents.map((e) => ({ ...e, day: view === "day" ? 0 : e.day })).filter((e) => view !== "day" || [3, 7, 8].includes(timedEvents.find((x) => x.id === e.id)?.day ?? -1));
  const see = (id: string) => setQuery({ event: id });
  const grid = view === "month" ? <MonthGrid days={monthDays()} onOpen={see} onDay={() => go(`${root}/calendar/day`)} /> : view === "list" ? <Agenda days={agendaDays()} onOpen={see} /> : <TimeGrid days={days} hours={Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`)} timed={shown} whole={view === "day" ? [] : wholeEvents} now={{ day: view === "day" ? 0 : 3, minute: 10 * 60 + 24 }} onOpen={see} onNew={() => setQuery({ dialog: "event" })} onDay={() => go(`${root}/calendar/day`)} />;
  return <>
    <Toolbar label="Calendar" wrap>
      <IconButton size="lg" label="Earlier" onClick={() => {}}><ChevronLeft /></IconButton><IconButton size="lg" label="Later" onClick={() => {}}><ChevronRight /></IconButton>
      <Button size="sm" variant="secondary" onClick={() => go(`${root}/calendar/${view}`)}>Today</Button>
      <Text as="h1" variant="heading" truncate>{view === "month" ? "January 2027" : view === "list" ? "Upcoming · next 60 days" : view === "day" ? "Thursday, 7 January" : "4 – 10 January 2027"}</Text><Spacer />
      <ButtonGroup aria-label="Calendar view">{["day", "week", "month", "list"].map((v) => <Button key={v} size="sm" variant="secondary" active={v === view} aria-pressed={v === view} onClick={() => go(`${root}/calendar/${v}`)}>{v[0]!.toUpperCase() + v.slice(1)}</Button>)}</ButtonGroup>
      <Button size="sm" onClick={() => setQuery({ dialog: "event" })}><Plus />Event</Button>
    </Toolbar>
    <Notice state={state} />
    <Loaded state={state} title="Calendar" empty={<EmptyState size="fill" icon={<CalendarDays />} title="A clear calendar" description="Nothing is planned in this period. Add an event or subscribe to a calendar." action={<Button onClick={() => setQuery({ dialog: "event" })}><Plus />New event</Button>} />}>{grid}</Loaded>
  </>;
}

function monthDays() {
  return Array.from({ length: 35 }, (_, i) => {
    const n = i - 3;
    const day = n < 1 ? 28 + n : n;
    const id = n < 1 ? `2026-12-${String(day).padStart(2, "0")}` : `2027-01-${String(Math.min(day, 31)).padStart(2, "0")}`;
    const events = timedEvents.filter((e) => e.day === ((i % 7) + 7) % 7 && n > 0 && n < 12).slice(0, 3).map((e) => ({ id: `${e.id}-${i}`, title: e.title, color: e.color, time: e.time.split(" – ")[0] }));
    return { id, name: id, weekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i % 7]!, number: String(day), outside: n < 1 || n > 31, today: n === 7, events };
  });
}
function agendaDays() {
  return week.slice(0, 6).map((d, i) => ({ ...d, events: timedEvents.filter((e) => e.day === i).map((e) => ({ id: e.id, title: e.title, color: e.color, place: e.place, time: e.time })) })).filter((d) => d.events.length);
}


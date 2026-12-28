import { useState } from "react";
import { Badge, Button, Stack } from "@twodb/blocks/atoms";
import { CalendarAgenda, type CalendarAgendaEvent, type CalendarAgendaView } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const calendars = [
 { id: "work", name: "Work", color: "var(--ion-deep)" },
 { id: "team", name: "Team rituals", color: "var(--tritium)" },
 { id: "personal", name: "Personal", color: "var(--transmute)" },
];
const initialEvents: CalendarAgendaEvent[] = [
 { id: 1, title: "Sprint planning", day: "2025-09-29", time: "09:30", calendar: "team" },
 { id: 2, title: "Pricing page review", day: "2025-09-29", time: "14:00", calendar: "work" },
 { id: 3, title: "Dentist", day: "2025-09-30", time: "08:15", calendar: "personal" },
 { id: 4, title: "Customer call: Acme", day: "2025-09-30", time: "16:00", calendar: "work" },
 { id: 5, title: "Design critique", day: "2025-10-01", time: "11:00", calendar: "team" },
 { id: 6, title: "Q4 roadmap draft due", day: "2025-10-03", time: "12:00", calendar: "work" },
 { id: 7, title: "Trail run with Sam", day: "2025-10-04", time: "07:30", calendar: "personal" },
];

export function CalendarAgendaExample() {
 const [events, setEvents] = useState(initialEvents);
 const [enabled, setEnabled] = useState(calendars.map((calendar) => calendar.id));
 const [view, setView] = useState<CalendarAgendaView>("week");
 const [weekend, setWeekend] = useState(false);
 const [offset, setOffset] = useState(0);
 const [opened, setOpened] = useState("");
 const add = (kind: "focus" | "one-on-one", day: string) => setEvents((current) => [...current, { id: Date.now(), title: kind === "focus" ? "Focus block" : "1:1 with Priya", day, time: "17:00", calendar: kind === "focus" ? "work" : "team" }]);
 return <AtomShowcase category="compound" title="Calendar agenda" description="A compact, filterable view of events across a day or work week, with navigation and quick event actions.">
  <AtomSection id="calendar-agenda-schedule" title="Calendar controls" description="Use the menus to filter calendars, switch views, include weekends, and add events. The previous and next buttons move by a week.">
   <div className="grid gap-4 px-4 py-5 lg:grid-cols-[minmax(0,28rem)_1fr] lg:items-start">
    <CalendarAgenda weekStart="2025-09-29" events={events} calendars={calendars} enabledCalendars={enabled} onEnabledCalendarsChange={setEnabled} view={view} onViewChange={setView} showWeekend={weekend} onShowWeekendChange={setWeekend} weekOffset={offset} onWeekOffsetChange={setOffset} onAddEvent={add} onUndo={() => setEvents(initialEvents)} undoDisabled={events.length === initialEvents.length} onEventOpen={(event) => setOpened(event.title)} />
    <Stack gap="sm" className="rounded-lg border border-outline bg-elevation-3 p-4">
     <Stack direction="row" align="center" justify="between"><p className="typ-caption-strong">Current state</p><Badge size="sm">{events.length} events</Badge></Stack>
     <p className="typ-body-muted">View: {view}{weekend ? " + weekends" : ""}</p><p className="typ-body-muted">Week offset: {offset}</p><p className="typ-body-muted">Visible calendars: {enabled.join(", ") || "none"}</p><p className="typ-body-muted">Last opened: {opened || "none"}</p>
     <Button size="sm" variant="ghost" onClick={() => { setEvents(initialEvents); setEnabled(calendars.map((calendar) => calendar.id)); setView("week"); setWeekend(false); setOffset(0); setOpened(""); }}>Reset example</Button>
    </Stack>
   </div>
  </AtomSection>
  <AtomSection id="calendar-agenda-uncontrolled" title="Uncontrolled day view" description="The component can manage its own filters, view, weekend option, and navigation."><div className="px-4 py-5"><CalendarAgenda weekStart="2025-09-29" events={initialEvents} calendars={calendars} defaultView="day" /></div></AtomSection>
  <AtomUsage label="CalendarAgenda" code={`<CalendarAgenda\n  weekStart="2025-09-29"\n  calendars={[\n    { id: "work", name: "Work", color: "var(--ion-deep)" },\n    { id: "team", name: "Team rituals", color: "var(--tritium)" },\n  ]}\n  events={events}\n  enabledCalendars={visibleCalendars}\n  onEnabledCalendarsChange={setVisibleCalendars}\n  view={view}\n  onViewChange={setView}\n  showWeekend={showWeekend}\n  onShowWeekendChange={setShowWeekend}\n  onAddEvent={(kind, day) => addEvent(kind, day)}\n  onUndo={undo}\n/>`} />
 </AtomShowcase>;
}


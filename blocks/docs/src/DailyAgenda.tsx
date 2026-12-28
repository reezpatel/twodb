import { useState } from "react";
import { DailyAgenda, type DailyAgendaDay, type DailyAgendaResponse } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const at = (hours: number, minutes = 0) => hours * 60 + minutes;
const days: DailyAgendaDay[] = [
 { key: "mon", label: "Mon", date: "Monday, October 6", now: at(11, 20), events: [
  { id: "standup", title: "Checkout squad standup", start: at(9, 30), end: at(9, 45), where: "Video call", video: true, guests: ["Maya King", "Jon Park", "Sofia Lee"] },
  { id: "review", title: "Pricing page design review", start: at(11), end: at(11, 45), where: "Video call", video: true, guests: ["Ada Olive", "Theo Lang", "Rae Moore", "Dev Shah", "Eli Wright"] },
  { id: "interview", title: "Interview: Senior iOS engineer", start: at(14), end: at(15), where: "Room 4B · Harbor floor", invite: true, guests: ["Nora Bell", "Owen Hart"] },
  { id: "one-on-one", title: "1:1 with Priya", start: at(16, 30), end: at(17), where: "Cafe corner", guests: ["Priya Raman"] },
 ] },
 { key: "tue", label: "Tue", date: "Tuesday, October 7", now: at(8, 10), events: [
  { id: "roadmap", title: "Roadmap planning", start: at(10), end: at(11, 30), where: "Boardroom", guests: ["Maya King", "Jon Park"] },
  { id: "marcus", title: "1:1 with Marcus", start: at(14), end: at(14, 30), where: "Google Meet", video: true, invite: true, guests: ["Marcus Reid"] },
 ] },
 { key: "wed", label: "Wed", date: "Wednesday, October 8", now: at(17, 5), events: [] },
];

export function DailyAgendaExample() {
 const [day, setDay] = useState("mon");
 const [responses, setResponses] = useState<Record<string, DailyAgendaResponse>>({});
 const [joined, setJoined] = useState<string[]>([]);
 const [opened, setOpened] = useState("");
 return <AtomShowcase category="compound" title="Daily agenda" description="A day’s meetings, with the current time, guests, live calls, and invitations in one compact schedule.">
  <AtomSection id="agenda-schedule" title="Schedule" description="Switch days, join the live review, and answer the interview invitation. Past events and declined invitations are quiet but remain readable.">
   <div className="grid gap-4 px-4 py-5 lg:grid-cols-[minmax(0,28rem)_1fr] lg:items-start">
    <DailyAgenda days={days} day={day} onDayChange={setDay} responses={responses} onResponse={(event, response) => setResponses((current) => { const next = { ...current }; if (response) next[event.id] = response; else delete next[event.id]; return next; })} joined={joined} onJoin={(event, value) => setJoined((current) => value ? [...new Set([...current, event.id])] : current.filter((id) => id !== event.id))} onEventOpen={(event) => setOpened(event.title)} />
    <div className="rounded-lg border border-outline bg-elevation-3 p-4"><p className="typ-caption-strong">Interaction state</p><p className="typ-body-muted mt-2">Selected day: {day}</p><p className="typ-body-muted">Last opened: {opened || "none"}</p><p className="typ-body-muted">Joined: {joined.length ? joined.join(", ") : "none"}</p><p className="typ-body-muted">Responses: {Object.entries(responses).map(([id, response]) => `${id}: ${response}`).join(", ") || "none"}</p></div>
   </div>
  </AtomSection>
  <AtomSection id="agenda-empty" title="Empty day" description="The current-time divider still gives the day a useful reference when there are no meetings."><div className="px-4 py-5"><DailyAgenda days={[days[2]!]} defaultDay="wed" /></div></AtomSection>
  <AtomUsage label="DailyAgenda" code={`<DailyAgenda\n  days={[\n    {\n      key: "mon",\n      label: "Mon",\n      date: "Monday, October 6",\n      now: 11 * 60 + 20,\n      events: [\n        {\n          id: "review",\n          title: "Pricing page design review",\n          start: 11 * 60,\n          end: 11 * 60 + 45,\n          where: "Video call",\n          video: true,\n          guests: [{ name: "Ada Olive" }, { name: "Theo Lang" }],\n        },\n      ],\n    },\n  ]}\n  responses={responses}\n  onResponse={(event, response) => respond(event.id, response)}\n  joined={joinedIds}\n  onJoin={(event, joined) => setJoined(event.id, joined)}\n/>`} />
 </AtomShowcase>;
}


import { useState } from "react";
import { Badge, Stack } from "@twodb/blocks/atoms";
import { TimeZonePlanner, type TimeZoneSlot } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const people = [
 { id: "you", name: "You", city: "Bengaluru", timeZone: "Asia/Kolkata" },
 { id: "lucas", name: "Lucas Moreau", city: "Paris", timeZone: "Europe/Paris" },
 { id: "maya", name: "Maya Chen", city: "New York", timeZone: "America/New_York" },
 { id: "aiko", name: "Aiko Tanaka", city: "Tokyo", timeZone: "Asia/Tokyo" },
];

export function TimeZonePlannerExample() {
 const [slot, setSlot] = useState<TimeZoneSlot | null>(null);
 return <AtomShowcase category="compound" title="Time Zone Planner" description="A 24-hour dial for finding a meeting across working hours and timezones.">
  <AtomSection id="time-zone-planner-interactive" title="Find a shared time" description="Drag the meeting or its edges. Focus the time in the middle and use Arrow keys for 15 minutes, Shift + Arrow for an hour, and + or − to change its length. Find best time scores every quarter hour.">
   <div className="grid gap-6 px-4 py-5 xl:grid-cols-[minmax(0,42rem)_1fr] xl:items-center">
    <TimeZonePlanner people={people} date={new Date("2026-12-15T12:00:00Z")} defaultStart={13 * 60 + 30} onChange={setSlot} />
    <Stack gap="sm"><p className="typ-body-muted">The first person sets the dial’s clock. Every other ring shifts by their offset on that day, including daylight-saving changes.</p><div><p className="typ-caption-strong">Selected slot</p>{slot ? <><p className="typ-code mt-2 break-all">{slot.start.toISOString()}</p><p className="typ-code break-all">{slot.end.toISOString()}</p><div className="mt-3 flex flex-wrap gap-2">{people.map((person) => <Badge key={person.id} tone={slot.available.includes(person.id) ? "success" : "neutral"} size="sm">{person.city}</Badge>)}</div></> : <p className="typ-hint mt-2">Move the meeting or choose Find best time.</p>}</div></Stack>
   </div>
  </AtomSection>
  <AtomSection id="time-zone-planner-custom-hours" title="Custom working hours" description="Each person can have a different working day. Local night is quiet; early and late hours remain distinct.">
   <div className="px-4 py-5"><TimeZonePlanner people={[{ id: "you", name: "You", city: "Bengaluru", timeZone: "Asia/Kolkata", workStart: 8, workEnd: 16 }, { id: "sam", name: "Sam Rivera", city: "London", timeZone: "Europe/London", workStart: 10, workEnd: 19 }]} date={new Date("2026-06-15T12:00:00Z")} defaultStart={10 * 60} defaultDuration={90} /></div>
  </AtomSection>
  <AtomSection id="time-zone-planner-disabled" title="Disabled"><div className="px-4 py-5"><TimeZonePlanner people={people.slice(0, 2)} date={new Date("2026-12-15T12:00:00Z")} disabled /></div></AtomSection>
  <AtomUsage label="TimeZonePlanner" code={`import { TimeZonePlanner } from "@twodb/blocks/compound";\n\n<TimeZonePlanner\n  people={[\n    { id: "you", name: "You", city: "Bengaluru", timeZone: "Asia/Kolkata" },\n    { id: "maya", name: "Maya", city: "New York", timeZone: "America/New_York" },\n  ]}\n  defaultStart={13 * 60 + 30}\n  defaultDuration={60}\n  onChange={(slot) => schedule(slot)}\n/>`} />
 </AtomShowcase>;
}

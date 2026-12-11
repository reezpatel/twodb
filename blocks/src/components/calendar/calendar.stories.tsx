import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../ui/button/button";
import { CalendarLayout } from "./calendar-layout";
import { CalendarSidebar } from "./calendar-sidebar";
import { EventAgenda, type AgendaEvent } from "./event-agenda";
import { EventEditor, type EventDraft } from "./event-editor";

const meta = { title: "Blocks/Business/Calendar", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const events: AgendaEvent[] = [
  { id: "1", title: "Planning", allDay: false, startAt: "2025-05-03T09:00:00Z", endAt: "2025-05-03T10:00:00Z", location: "Room 4" },
  { id: "2", title: "Offsite", allDay: true, startDate: "2025-05-10", endDate: "2025-05-12" },
];

function Sidebar() {
  const [name, setName] = React.useState("");
  return (
    <CalendarSidebar
      title="TwoDay"
      tagline="Make room for your day."
      calendars={[{ id: "a", name: "Work", color: "#3b82f6" }, { id: "b", name: "Home", color: "#10b981" }]}
      calendarId="a"
      onSelect={() => {}}
      spaces={[{ id: "s", name: "Personal" }]}
      spaceId="s"
      onSpaceChange={() => {}}
      name={name}
      onNameChange={setName}
      onCreate={() => {}}
    />
  );
}

export const Agenda: Story = {
  render: () => {
    const [draft, setDraft] = React.useState<EventDraft | null>(null);
    return (
      <div className="h-[640px]">
        <CalendarLayout
          sidebar={<Sidebar />}
          title="Work"
          subtitle="Agenda · local events"
          actions={<Button onClick={() => setDraft({ title: "", description: "", location: "", allDay: false, start: "", end: "" })}>New event</Button>}
          month="2025-05"
          onMonthChange={() => {}}
        >
          <div className="grid gap-6 md:grid-cols-[1fr_1fr]">
            <EventAgenda events={events} onSelect={() => setDraft({ id: "1", title: "Planning", description: "", location: "Room 4", allDay: false, start: "2025-05-03T09:00", end: "2025-05-03T10:00" })} footer="Up to 500 events per month." />
            {draft && <EventEditor draft={draft} onChange={setDraft} onAllDay={(allDay) => setDraft({ ...draft, allDay })} onSave={() => {}} onDelete={() => {}} onClose={() => setDraft(null)} />}
          </div>
        </CalendarLayout>
      </div>
    );
  },
};

export const EmptyWithError: Story = {
  render: () => (
    <div className="h-[360px]">
      <CalendarLayout sidebar={<Sidebar />} title="Work" error="Could not load events.">
        <EventAgenda events={[]} onSelect={() => {}} emptyText="No events this month. Add an event to get started." />
      </CalendarLayout>
    </div>
  ),
};

export const Editor: Story = {
  render: () => {
    const [d, setD] = React.useState<EventDraft>({ id: "1", title: "Planning", description: "Quarterly", location: "Room 4", allDay: false, start: "2025-05-03T09:00", end: "2025-05-03T10:00" });
    return (
      <div className="p-6">
        <EventEditor draft={d} onChange={setD} onAllDay={(allDay) => setD({ ...d, allDay })} onSave={() => {}} onDelete={() => {}} onClose={() => {}} />
      </div>
    );
  },
};

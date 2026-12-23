import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../design-elements/atoms/button/button";
import { CalendarLayout } from "./calendar-layout";
import { Sidebar } from "../compounds/sidebar";
import { NativeSelect } from "../design-elements/atoms/select/native-select";
import { Input } from "../design-elements/atoms/input/input";
import { EventAgenda, type AgendaEvent } from "./event-agenda";
import { EventEditor, type EventDraft } from "./event-editor";

const meta = { title: "Blocks/Business/Calendar", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const events: AgendaEvent[] = [
  { id: "1", title: "Planning", allDay: false, startAt: "2025-05-03T09:00:00Z", endAt: "2025-05-03T10:00:00Z", location: "Room 4" },
  { id: "2", title: "Offsite", allDay: true, startDate: "2025-05-10", endDate: "2025-05-12" },
];

function CalendarNav() {
  const [name, setName] = React.useState("");
  return (
    <Sidebar
      title="TwoDay"
      resizable={false}
      items={[
        { id: "a", label: "Work", active: true },
        { id: "b", label: "Home" },
      ]}
      footer={
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setName("");
          }}
        >
          <NativeSelect aria-label="Space" size="sm" defaultValue="s">
            <option value="s">Personal</option>
          </NativeSelect>
          <Input aria-label="Calendar name" size="sm" value={name} onChange={(event) => setName(event.target.value)} placeholder="New calendar" />
          <Button type="submit" size="sm" variant="secondary">
            Create calendar
          </Button>
        </form>
      }
    />
  );
}

export const Agenda: Story = {
  render: () => {
    const [draft, setDraft] = React.useState<EventDraft | null>(null);
    return (
      <div className="h-[640px]">
        <CalendarLayout
          sidebar={<CalendarNav />}
          title="Work"
          subtitle="Agenda · local events"
          actions={<Button onClick={() => setDraft({ title: "", description: "", location: "", allDay: false, start: "", end: "" })}>New event</Button>}
          month="2025-05"
          onMonthChange={() => {}}
        >
          <div className="grid gap-6 md:grid-cols-[1fr_1fr]">
            <EventAgenda
              events={events}
              onSelect={() =>
                setDraft({ id: "1", title: "Planning", description: "", location: "Room 4", allDay: false, start: "2025-05-03T09:00", end: "2025-05-03T10:00" })
              }
              footer="Up to 500 events per month."
            />
            {draft && (
              <EventEditor
                draft={draft}
                onChange={setDraft}
                onAllDay={(allDay) => setDraft({ ...draft, allDay })}
                onSave={() => {}}
                onDelete={() => {}}
                onClose={() => setDraft(null)}
              />
            )}
          </div>
        </CalendarLayout>
      </div>
    );
  },
};

export const EmptyWithError: Story = {
  render: () => (
    <div className="h-[360px]">
      <CalendarLayout sidebar={<CalendarNav />} title="Work" error="Could not load events.">
        <EventAgenda events={[]} onSelect={() => {}} emptyText="No events this month. Add an event to get started." />
      </CalendarLayout>
    </div>
  ),
};

export const Editor: Story = {
  render: () => {
    const [d, setD] = React.useState<EventDraft>({
      id: "1",
      title: "Planning",
      description: "Quarterly",
      location: "Room 4",
      allDay: false,
      start: "2025-05-03T09:00",
      end: "2025-05-03T10:00",
    });
    return (
      <div className="p-6">
        <EventEditor draft={d} onChange={setD} onAllDay={(allDay) => setD({ ...d, allDay })} onSave={() => {}} onDelete={() => {}} onClose={() => {}} />
      </div>
    );
  },
};

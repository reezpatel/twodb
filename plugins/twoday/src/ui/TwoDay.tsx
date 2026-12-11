import { AppShell, Button, CalendarLayout, CalendarSidebar, EventAgenda, EventEditor } from "@twodb/blocks";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { useMemo } from "react";
import { useCalendar } from "./hooks/useCalendar";
import { createTwoDayClient } from "./lib/twoday-client";

/**
 * TwoDay scene: calendar sidebar + month agenda + event editor, all from @twodb/blocks.
 * All logic lives in the holding hook; this component wires its result to blocks.
 */
export function TwoDay({ host }: { host: ConsolePluginContext }) {
  const client = useMemo(() => createTwoDayClient(host), [host]);
  const c = useCalendar(client, host.workspaceId, host.spaceIds);
  return (
    <AppShell height="viewport">
      <CalendarLayout
        sidebar={
          <CalendarSidebar
            title="TwoDay"
            tagline="Make room for your day."
            calendars={c.calendars}
            calendarId={c.calendarId}
            onSelect={c.selectCalendar}
            spaces={c.spaces}
            spaceId={c.spaceId}
            onSpaceChange={c.setSpaceId}
            name={c.name}
            onNameChange={c.setName}
            onCreate={() => void c.createCalendar()}
            busy={c.busy}
          />
        }
        title={c.calendars.find((cal) => cal.id === c.calendarId)?.name ?? "Calendar"}
        subtitle="Agenda · local events"
        actions={
          <Button disabled={!c.calendarId || c.busy} onClick={c.add}>
            New event
          </Button>
        }
        error={c.error}
        month={c.month}
        onMonthChange={c.setMonth}
      >
        <div className="grid gap-6 md:grid-cols-[minmax(220px,1fr)_minmax(280px,1.2fr)]">
          <EventAgenda
            events={c.events}
            onSelect={(id) => {
              const event = c.events.find((e) => e.id === id);
              if (event) c.edit(event);
            }}
            loading={c.loading}
            disabled={c.busy}
            emptyText={c.calendars.length ? "No events this month. Add an event to get started." : "Create a calendar in a space to get started."}
            footer="Up to 500 events per month. Invitations and provider sync are not enabled."
          />
          {c.draft && (
            <EventEditor
              draft={c.draft}
              busy={c.busy}
              onChange={c.setDraft}
              onAllDay={c.toggleAllDay}
              onSave={c.save}
              onDelete={c.remove}
              onClose={() => c.setDraft(null)}
            />
          )}
        </div>
      </CalendarLayout>
    </AppShell>
  );
}

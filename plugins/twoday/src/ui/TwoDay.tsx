import { AppShell, Button, CalendarLayout, EventAgenda, EventEditor, Field, Input, Select, Sidebar } from "@twodb/blocks";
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
          <Sidebar
            title="TwoDay"
            toolbar={
              <form
                className="grid gap-2 rounded-sm border border-outline p-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void c.createCalendar();
                }}
              >
                <h2 className="text-xs font-medium text-ink">New calendar</h2>
                <Field label="Space">
                  <Select required value={c.spaceId} onValueChange={c.setSpaceId} options={c.spaces.map((space) => ({ value: space.id, label: space.name }))} />
                </Field>
                <Field label="Name">
                  <Input required maxLength={200} value={c.name} onChange={(event) => c.setName(event.target.value)} />
                </Field>
                <Button type="submit" variant="secondary" size="sm" disabled={c.busy || !c.spaceId}>
                  Create calendar
                </Button>
              </form>
            }
            items={c.calendars.map((calendar) => ({
              id: calendar.id,
              label: calendar.name,
              icon: (
                <span aria-hidden style={calendar.color ? { color: calendar.color } : undefined}>
                  ●
                </span>
              ),
              onSelect: () => c.selectCalendar(calendar.id),
            }))}
            activeId={c.calendarId}
            empty="No calendars yet"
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

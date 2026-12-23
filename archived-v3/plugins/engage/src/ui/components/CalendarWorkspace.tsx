import { useEffect, useState } from "react";
import { Button, EventAgenda, EventDetail } from "@twodb/blocks";
import type { Account, CalendarEvent, EngageClient } from "../lib/engage-client";

const range = (month: string) => {
  const [year, value] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(year, value, 1)).toISOString().slice(0, 10) };
};
export function CalendarWorkspace({
  client,
  account,
  month,
  busy,
  onSync,
  revision,
}: {
  client: EngageClient;
  account: Account;
  month: string;
  busy: boolean;
  onSync: (from: string, to: string) => Promise<void>;
  revision: number;
}) {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const bounds = range(month);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setSelected(null);
    client
      .listEvents(account.id, bounds.from, bounds.to)
      .then((rows) => active && setEvents(rows))
      .catch((cause) => active && setError(cause.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [client, account.id, month, revision]);
  return (
    <div className="grid gap-6 md:grid-cols-[minmax(220px,1fr)_minmax(280px,1.2fr)]">
      <div>
        <Button variant="secondary" disabled={busy} onClick={() => void onSync(bounds.from, bounds.to)}>
          Sync calendar
        </Button>
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <EventAgenda
          events={events}
          onSelect={(id) => setSelected(events.find((event) => event.id === id) ?? null)}
          loading={loading}
          emptyText="No events this month. Sync to import read-only Google Calendar events."
          footer="Provider events cannot be edited in Engage."
        />
      </div>
      {selected ? <EventDetail event={selected} /> : null}
    </div>
  );
}

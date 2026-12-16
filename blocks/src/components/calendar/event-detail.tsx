import { Card, CardContent, CardHeader, CardTitle } from "../ui/card/card";
import { DescriptionList } from "../ui/description-list/description-list";
import type { AgendaEvent } from "../calendar/event-agenda";

export interface EventDetailProps {
  event: AgendaEvent & { description?: string };
}
/** Provider-safe, read-only calendar event details. */
export function EventDetail({ event }: EventDetailProps) {
  const range = event.allDay
    ? `${event.startDate} → ${event.endDate} (exclusive)`
    : `${new Date(event.startAt!).toLocaleString()} → ${new Date(event.endAt!).toLocaleString()}`;
  return (
    <Card data-slot="event-detail">
      <CardHeader>
        <CardTitle>{event.title || "(untitled event)"}</CardTitle>
      </CardHeader>
      <CardContent>
        <DescriptionList
          labelWidth="lg"
          items={[
            { label: "When", value: range },
            { label: "Location", value: event.location || "—" },
            { label: "Description", value: event.description || "—" },
            { label: "Source", value: "Read-only provider event" },
          ]}
        />
      </CardContent>
    </Card>
  );
}

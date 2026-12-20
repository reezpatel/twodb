import { MapPin } from "lucide-react";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { EmptyStateBlock } from "../../design-elements/compounds/empty-state/empty-state";
import { Text } from "../../ui/text/text";
import { cn } from "../../../lib/utils";
import { dayHeading, eventTimeRange, toDate, dateKey } from "../engage-format";
import { toneDot } from "../engage-tone";
import type { EngageCalendar, EngageEvent } from "../engage-types";

export interface AgendaListProps {
  events: EngageEvent[];
  calendars: EngageCalendar[];
  selectedId?: string;
  onSelect?: (id: string) => void;
}

/** Events grouped by day. */
export function AgendaList({ events, calendars, selectedId, onSelect }: AgendaListProps) {
  const visible = events.filter((e) => calendars.find((c) => c.id === e.calendarId)?.visible !== false).sort((a, b) => a.start.localeCompare(b.start));
  if (!visible.length) return <EmptyStateBlock title="Nothing scheduled" description="Events from your calendars show up here." />;
  const groups = new Map<string, EngageEvent[]>();
  for (const e of visible) {
    const k = dateKey(toDate(e.start));
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  return (
    <div data-slot="agenda-list">
      {[...groups].map(([k, list]) => (
        <section key={k}>
          <Text as="h4" variant="label" className="sticky top-0 border-b border-outline bg-paper/95 px-4 py-1.5 backdrop-blur">{dayHeading(toDate(k))}</Text>
          {list.map((e) => {
            const cal = calendars.find((c) => c.id === e.calendarId);
            return (
              <button key={e.id} type="button" aria-current={selectedId === e.id ? "true" : undefined} onClick={() => onSelect?.(e.id)} className={cn("flex w-full gap-3 border-b border-outline px-4 py-3 text-left outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep", selectedId === e.id ? "bg-stone" : "hover:bg-stone/50")}>
                <span className={cn("w-1 shrink-0 self-stretch rounded-full", toneDot[cal?.tone ?? "neutral"])} />
                <span className="min-w-0 flex-1">
                  <Text variant="body" weight="medium" truncate>{e.title}</Text>
                  <Text variant="caption">{eventTimeRange(e.start, e.end, e.allDay)}</Text>
                  {e.location ? <Text variant="caption" className="flex items-center gap-1"><MapPin className="size-3" />{e.location}</Text> : null}
                </span>
                {e.invite?.response === "needs-action" ? <Badge tone="info" size="sm">Invite</Badge> : null}
              </button>
            );
          })}
        </section>
      ))}
    </div>
  );
}

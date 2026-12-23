import * as React from "react";
import { cn } from "../../lib/utils";

export interface AgendaEvent {
  id: string;
  title: string;
  allDay: boolean;
  startDate?: string | null;
  endDate?: string | null;
  startAt?: string | number | null;
  endAt?: string | number | null;
  location?: string | null;
}

export interface EventAgendaProps {
  events: AgendaEvent[];
  onSelect: (id: string) => void;
  loading?: boolean;
  disabled?: boolean;
  emptyText?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

function eventRange(e: AgendaEvent) {
  return e.allDay
    ? `${e.startDate} → ${e.endDate} (exclusive) · All day`
    : `${new Date(e.startAt!).toLocaleString()} → ${new Date(e.endAt!).toLocaleString()}`;
}

/** Month agenda: one row per event. */
function EventAgenda({ events, onSelect, loading, disabled, emptyText, footer, className }: EventAgendaProps) {
  return (
    <section data-slot="event-agenda" aria-label="Agenda" aria-busy={loading} className={cn("min-w-0", className)}>
      {loading ? (
        <p role="status" className="text-ink-muted">
          Loading events…
        </p>
      ) : events.length === 0 ? (
        <p className="text-ink-muted">{emptyText ?? "No events."}</p>
      ) : (
        <ul className="divide-y divide-outline">
          {events.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSelect(e.id)}
                className="block w-full px-2.5 py-4 text-left outline-none transition-colors hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep disabled:opacity-45"
              >
                <strong className="block font-sans text-[15px] text-ink">{e.title}</strong>
                <small className="mt-1 block text-[13px] break-words text-ink-muted">{eventRange(e)}</small>
                {e.location ? <small className="mt-1 block text-[13px] break-words text-ink-muted">{e.location}</small> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {footer ? <p className="mt-4 text-[13px] text-ink-muted">{footer}</p> : null}
    </section>
  );
}

export { EventAgenda };

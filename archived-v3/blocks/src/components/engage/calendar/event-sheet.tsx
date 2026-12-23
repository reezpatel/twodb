import { CalendarDays, Clock, MapPin, Trash2, Users, X } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { Button } from "../../design-elements/atoms/button/button";
import { Input } from "../../design-elements/atoms/input/input";
import { Select } from "../../design-elements/atoms/select/select";
import { Switch } from "../../design-elements/atoms/switch/switch";
import { Textarea } from "../../ui/form/textarea";
import { Label } from "../../ui/form/label";
import { IconButton } from "../../ui/icon-button/icon-button";
import { Text } from "../../ui/text/text";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { dayHeading, eventTimeRange, toDate } from "../engage-format";
import type { EngageCalendar, EngageEvent, InviteResponse } from "../engage-types";

const sheetVariants = cva("flex min-h-0 flex-col bg-paper text-ink", {
  variants: { presentation: { screen: "h-full", panel: "h-full border-l border-outline", dialog: "h-[34rem] w-full max-w-lg rounded-[12px] border border-outline" } },
  defaultVariants: { presentation: "screen" },
});

const RESPONSE: Record<InviteResponse, { label: string; tone: "info" | "success" | "warning" | "danger" }> = {
  "needs-action": { label: "No reply", tone: "info" },
  accepted: { label: "Going", tone: "success" },
  tentative: { label: "Maybe", tone: "warning" },
  declined: { label: "Declined", tone: "danger" },
};

export interface EventSheetProps extends VariantProps<typeof sheetVariants> {
  mode: "view" | "edit";
  event: EngageEvent;
  calendars: EngageCalendar[];
  onChange?: (event: EngageEvent) => void;
  onSave?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onClose?: () => void;
  className?: string;
}

/** View or edit an event. Provider-synced calendars are read-only. */
export function EventSheet({ mode, event, calendars, onChange, onSave, onEdit, onDelete, onClose, presentation, className }: EventSheetProps) {
  const cal = calendars.find((c) => c.id === event.calendarId);
  const readOnly = cal ? !cal.owned : false;
  const set = <K extends keyof EngageEvent>(k: K, v: EngageEvent[K]) => onChange?.({ ...event, [k]: v });
  return (
    <section data-slot="event-sheet" className={cn(sheetVariants({ presentation }), className)}>
      <header className="flex items-center gap-2 border-b border-outline px-3 py-2">
        <IconButton label="Close" onClick={onClose}><X /></IconButton>
        <Text variant="heading" grow>{mode === "edit" ? (event.id ? "Edit event" : "New event") : "Event"}</Text>
        {mode === "edit" ? <Button size="sm" onClick={onSave}>Save</Button> : readOnly ? <Badge size="sm">Read-only</Badge> : <Button size="sm" variant="secondary" onClick={onEdit}>Edit</Button>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {mode === "edit" ? (
          <div className="flex flex-col gap-4">
            <Input size="heading" appearance="bare" aria-label="Title" placeholder="Add title" value={event.title} onChange={(e) => set("title", e.target.value)} />
            <div className="flex items-center gap-3"><Switch id="allday" checked={event.allDay} onCheckedChange={(v) => set("allDay", v)} /><Label htmlFor="allday">All day</Label></div>
            <div className="grid grid-cols-2 gap-3">
              <Input type={event.allDay ? "date" : "datetime-local"} aria-label="Start" value={event.start} onChange={(e) => set("start", e.target.value)} />
              <Input type={event.allDay ? "date" : "datetime-local"} aria-label="End" value={event.end} onChange={(e) => set("end", e.target.value)} />
            </div>
            <Select aria-label="Calendar" value={event.calendarId} onValueChange={(v) => set("calendarId", v)} options={calendars.filter((c) => c.owned).map((c) => ({ value: c.id, label: c.name }))} />
            <Input aria-label="Location" placeholder="Location" value={event.location ?? ""} onChange={(e) => set("location", e.target.value)} />
            <Textarea aria-label="Description" placeholder="Description" value={event.description ?? ""} onChange={(e) => set("description", e.target.value)} />
            <Input aria-label="Guests" placeholder="Add guests by email" value={(event.attendees ?? []).map((a) => a.address).join(", ")} onChange={(e) => set("attendees", e.target.value.split(",").map((s) => s.trim()).filter(Boolean).map((address) => ({ name: address, address, response: "needs-action" as const })))} />
            <Text variant="hint">Guests get an invitation by email from the sending account.</Text>
            {event.id ? <Button variant="outlineDanger" onClick={onDelete}><Trash2 />Delete event</Button> : null}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <Text as="h3" variant="title">{event.title}</Text>
            <Text variant="body" className="flex items-center gap-3"><CalendarDays className="size-4 text-ink-muted" />{dayHeading(toDate(event.start))}</Text>
            <Text variant="body" className="flex items-center gap-3"><Clock className="size-4 text-ink-muted" />{eventTimeRange(event.start, event.end, event.allDay)}</Text>
            {event.location ? <Text variant="body" className="flex items-center gap-3"><MapPin className="size-4 text-ink-muted" />{event.location}</Text> : null}
            {event.description ? <Text variant="body">{event.description}</Text> : null}
            {event.attendees?.length ? (
              <div>
                <Text variant="label" className="mb-1 flex items-center gap-2"><Users className="size-3.5" />Guests</Text>
                {event.attendees.map((a) => (
                  <div key={a.address} className="flex items-center gap-2 py-1"><Text variant="body" grow truncate>{a.name}</Text><Badge size="sm" tone={RESPONSE[a.response].tone}>{RESPONSE[a.response].label}</Badge></div>
                ))}
              </div>
            ) : null}
            <Text variant="caption">{cal?.name}{readOnly ? " · synced from provider, edit it there" : ""}</Text>
            {!readOnly ? <Button variant="outlineDanger" onClick={onDelete}><Trash2 />Delete event</Button> : null}
          </div>
        )}
      </div>
    </section>
  );
}

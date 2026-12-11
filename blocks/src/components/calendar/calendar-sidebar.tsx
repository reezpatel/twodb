import { cn } from "../../lib/utils";
import { Button } from "../ui/button/button";
import { Field } from "../ui/field/field";
import { Input } from "../ui/form/input";
import { Select } from "../ui/select/select";

export interface CalendarSummary {
  id: string;
  name: string;
  color?: string;
}

export interface CalendarSidebarProps {
  title: string;
  tagline?: string;
  calendars: CalendarSummary[];
  calendarId: string;
  onSelect: (id: string) => void;
  spaces: { id: string; name: string }[];
  spaceId: string;
  onSpaceChange: (id: string) => void;
  name: string;
  onNameChange: (name: string) => void;
  onCreate: () => void;
  busy?: boolean;
  className?: string;
}

/** Calendar list plus the "new calendar" form. */
function CalendarSidebar({ title, tagline, calendars, calendarId, onSelect, spaces, spaceId, onSpaceChange, name, onNameChange, onCreate, busy, className }: CalendarSidebarProps) {
  return (
    <aside data-slot="calendar-sidebar" className={cn("flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-r border-outline bg-stone p-5 max-md:w-full", className)}>
      <div>
        <h1 className="font-sans text-2xl font-bold text-ink">{title}</h1>
        {tagline ? <p className="mt-1 text-[14px] text-ink-muted">{tagline}</p> : null}
      </div>
      <nav aria-label="Calendars" className="grid gap-2">
        {calendars.map((cal) => (
          <Button
            key={cal.id}
            variant={cal.id === calendarId ? "primary" : "secondary"}
            width="full"
            align="start"
            aria-current={cal.id === calendarId ? "page" : undefined}
            onClick={() => onSelect(cal.id)}
          >
            <span aria-hidden style={cal.color ? { color: cal.color } : undefined}>
              ●
            </span>
            <span className="truncate">{cal.name}</span>
          </Button>
        ))}
      </nav>
      <form
        className="grid gap-3 border-t border-outline pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          onCreate();
        }}
      >
        <h2 className="font-sans text-[15px] font-semibold text-ink">New calendar</h2>
        <Field label="Space">
          <Select required value={spaceId} onChange={(e) => onSpaceChange(e.target.value)}>
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Name">
          <Input required maxLength={200} value={name} onChange={(e) => onNameChange(e.target.value)} />
        </Field>
        <Button type="submit" variant="secondary" disabled={busy || !spaceId}>
          Create calendar
        </Button>
      </form>
    </aside>
  );
}

export { CalendarSidebar };

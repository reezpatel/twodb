import { Plus } from "lucide-react";
import { Checkbox } from "../../ui/form/checkbox";
import { Label } from "../../ui/form/label";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { Button } from "../../design-elements/atoms/button/button";
import { Text } from "../../ui/text/text";
import { cn } from "../../../lib/utils";
import { toneDot } from "../engage-tone";
import type { EngageAccount, EngageCalendar } from "../engage-types";

export interface CalendarSourcesProps {
  calendars: EngageCalendar[];
  accounts: EngageAccount[];
  onToggle?: (id: string, visible: boolean) => void;
  onAdd?: () => void;
}

/** Show/hide calendars, grouped by account. Engage-owned calendars are marked. */
export function CalendarSources({ calendars, accounts, onToggle, onAdd }: CalendarSourcesProps) {
  const groups = [
    { id: "own", title: "Engage", items: calendars.filter((c) => c.owned) },
    ...accounts.map((a) => ({ id: a.id, title: a.address, items: calendars.filter((c) => !c.owned && c.accountId === a.id) })),
  ].filter((g) => g.items.length);
  return (
    <div data-slot="calendar-sources" className="flex flex-col gap-4">
      {groups.map((g) => (
        <section key={g.id}>
          <Text variant="label" className="mb-1">{g.title}</Text>
          {g.items.map((c) => (
            <div key={c.id} className="flex items-center gap-3 py-1.5">
              <Checkbox id={`cal-${c.id}`} checked={c.visible} onCheckedChange={(v) => onToggle?.(c.id, v === true)} />
              <span aria-hidden className={cn("size-3 rounded-full border border-outline", toneDot[c.tone])} />
              <Label htmlFor={`cal-${c.id}`} className="flex-1">{c.name}</Label>
              {c.owned ? null : <Badge size="sm">Read-only sync</Badge>}
            </div>
          ))}
        </section>
      ))}
      <Button variant="ghost" size="sm" align="start" onClick={onAdd}><Plus />Add calendar</Button>
    </div>
  );
}

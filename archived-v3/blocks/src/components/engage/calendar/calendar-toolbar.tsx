import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button } from "../../design-elements/atoms/button/button";
import { IconButton } from "../../ui/icon-button/icon-button";
import { SegmentedControl } from "../../ui/segmented-control/segmented-control";
import { Text } from "../../ui/text/text";

export type CalendarView = "month" | "week" | "day" | "agenda";

export interface CalendarToolbarProps {
  label: string;
  view: CalendarView;
  views?: CalendarView[];
  onView: (v: CalendarView) => void;
  onPrev?: () => void;
  onNext?: () => void;
  onToday?: () => void;
  onCreate?: () => void;
}

const LABELS: Record<CalendarView, string> = { month: "Month", week: "Week", day: "Day", agenda: "Agenda" };

/** Date navigation + view switch + create. */
export function CalendarToolbar({ label, view, views = ["month", "week", "day", "agenda"], onView, onPrev, onNext, onToday, onCreate }: CalendarToolbarProps) {
  return (
    <div data-slot="calendar-toolbar" className="flex flex-wrap items-center gap-2 border-b border-outline px-4 py-2">
      <IconButton label="Previous" onClick={onPrev}><ChevronLeft /></IconButton>
      <IconButton label="Next" onClick={onNext}><ChevronRight /></IconButton>
      <Text variant="heading" grow truncate>{label}</Text>
      <Button size="sm" variant="ghost" onClick={onToday}>Today</Button>
      <SegmentedControl aria-label="Calendar view" value={view} onChange={onView} options={views.map((v) => ({ value: v, label: LABELS[v] }))} />
      {onCreate ? <Button size="sm" onClick={onCreate}><Plus />New</Button> : null}
    </div>
  );
}

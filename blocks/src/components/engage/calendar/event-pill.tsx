import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { timeLabel, toDate } from "../engage-format";
import type { EngageEvent, EngageTone } from "../engage-types";

const pillVariants = cva("block w-full truncate rounded-[4px] border-l-[3px] text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: {
    tone: {
      neutral: "border-stone-hatch bg-stone",
      ion: "border-ion-deep bg-ion/40",
      tritium: "border-tritium bg-tritium/40",
      transmute: "border-transmute bg-transmute/40",
      materials: "border-materials bg-materials/40",
    } satisfies Record<EngageTone, string>,
    size: { xs: "px-1 py-0 text-[10px] leading-4", sm: "px-1.5 py-0.5 text-[11px] leading-4", md: "px-2 py-1 text-xs leading-4" },
    pending: { true: "border-dashed opacity-80", false: "" },
  },
  defaultVariants: { tone: "ion", size: "sm", pending: false },
});

export interface EventPillProps extends VariantProps<typeof pillVariants> {
  event: EngageEvent;
  showTime?: boolean;
  onSelect?: (id: string) => void;
  className?: string;
}

/** Compact event label used in month cells and day columns. Color = calendar. */
export function EventPill({ event, tone, size, showTime, onSelect, className }: EventPillProps) {
  const pending = event.invite?.response === "needs-action";
  return (
    <button type="button" data-slot="event-pill" onClick={() => onSelect?.(event.id)} className={cn(pillVariants({ tone, size, pending }), className)}>
      {showTime && !event.allDay ? <span className="mr-1 text-ink-muted">{timeLabel(toDate(event.start))}</span> : null}
      <span className="font-medium text-ink">{event.title}</span>
    </button>
  );
}
export { pillVariants as eventPillVariants };

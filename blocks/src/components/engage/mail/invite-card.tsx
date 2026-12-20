import { CalendarClock, Check, HelpCircle, X } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { Button } from "../../design-elements/atoms/button/button";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { Text } from "../../ui/text/text";
import { eventTimeRange, toDate, dayHeading } from "../engage-format";
import type { EngageEvent, InviteResponse } from "../engage-types";

const cardVariants = cva("rounded-[10px] border border-outline", {
  variants: { surface: { paper: "bg-paper", stone: "bg-stone" }, padding: { md: "p-4", sm: "p-3" } },
  defaultVariants: { surface: "stone", padding: "md" },
});

export interface InviteCardProps extends VariantProps<typeof cardVariants> {
  event: EngageEvent;
  response: InviteResponse;
  busy?: boolean;
  /** Overlaps with an existing event. */
  conflictWith?: string;
  onRespond?: (response: Exclude<InviteResponse, "needs-action">) => void;
  className?: string;
}

const LABEL: Record<InviteResponse, { text: string; tone: "info" | "success" | "warning" | "danger" }> = {
  "needs-action": { text: "Awaiting your reply", tone: "info" },
  accepted: { text: "You accepted", tone: "success" },
  tentative: { text: "You said maybe", tone: "warning" },
  declined: { text: "You declined", tone: "danger" },
};

/** Calendar invitation (iMIP) shown inside an email, with Accept / Maybe / Decline. */
export function InviteCard({ event, response, busy, conflictWith, onRespond, surface, padding, className }: InviteCardProps) {
  const start = toDate(event.start);
  return (
    <section data-slot="invite-card" aria-label="Calendar invitation" className={cn(cardVariants({ surface, padding }), className)}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[8px] border border-outline bg-paper"><CalendarClock className="size-5" strokeWidth={1.5} /></span>
        <div className="min-w-0 flex-1">
          <Text variant="heading" truncate>{event.title}</Text>
          <Text variant="caption">{dayHeading(start)} · {eventTimeRange(event.start, event.end, event.allDay)}</Text>
          {event.location ? <Text variant="caption">{event.location}</Text> : null}
          {event.organizer ? <Text variant="caption">Organizer: {event.organizer}</Text> : null}
        </div>
        <Badge tone={LABEL[response].tone} size="sm">{LABEL[response].text}</Badge>
      </div>
      {conflictWith ? <Text variant="danger" className="mt-3 text-xs">Overlaps with “{conflictWith}”.</Text> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant={response === "accepted" ? "success" : "secondary"} disabled={busy} onClick={() => onRespond?.("accepted")}><Check />Accept</Button>
        <Button size="sm" variant={response === "tentative" ? "warning" : "secondary"} disabled={busy} onClick={() => onRespond?.("tentative")}><HelpCircle />Maybe</Button>
        <Button size="sm" variant={response === "declined" ? "danger" : "secondary"} disabled={busy} onClick={() => onRespond?.("declined")}><X />Decline</Button>
      </div>
      <Text variant="tiny" className="mt-2">Your reply is sent by email to the organizer.</Text>
    </section>
  );
}

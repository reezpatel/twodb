import { dayAt } from "@twodb/app-kit";
import { Badge, Button, ButtonGroup, Card, CardContent, Stack, Text } from "@twodb/blocks";
import { CalendarDays } from "lucide-react";
import type { Answer, EventRow, Invite } from "../api/engage.ts";
import { useEngage } from "../parts/context.tsx";
import { useQuickAction, useRead } from "../parts/data.ts";
import { useGo } from "../parts/nav.tsx";

const WORDS: [Answer, string][] = [["Yes", "Yes"], ["Maybe", "Maybe"], ["No", "No"]];

/** Buttons to answer an invitation, with the answer given so far. */
export function AnswerButtons({ event }: { event: EventRow }) {
  const { host, mine } = useEngage();
  const now = event.guests.find((g) => mine.includes(g.person.address.toLowerCase()))?.answer;
  const answer = useQuickAction((answer: Answer) => host.call("engage.event.answer", { id: event.id, answer, note: null }), ["calendar", "mail"], "Your answer was sent.");
  return (
    <ButtonGroup aria-label="Your answer">
      {WORDS.map(([value, label]) => (
        <Button key={value} size="sm" variant="secondary" active={now === value} aria-pressed={now === value} disabled={answer.busy} onClick={() => answer.run(value)}>
          {label}
        </Button>
      ))}
    </ButtonGroup>
  );
}

/** An invitation that came with a mail. */
export function InviteBox({ of: i }: { of: Invite }) {
  const { show, zone } = useEngage();
  const go = useGo();
  const event = useRead("calendar", "engage.event.get", { id: i.event_id ?? "" }, !!i.event_id && !i.cancelled);
  return (
    <Card>
      <CardContent>
        <Stack direction="row" gap="md" align="center" wrap>
          <CalendarDays aria-hidden />
          <Stack grow>
            <Text type="body-bold">
              {i.title || "Without a title"} {i.cancelled ? <Badge tone="danger" size="sm">Cancelled</Badge> : null}
            </Text>
            <Text variant="caption">
              {show.full(i.starts_at)}
              {event.data?.location ? ` · ${event.data.location}` : ""}
            </Text>
          </Stack>
          {event.data ? <AnswerButtons event={event.data} /> : null}
          <Button size="sm" variant="quiet" onClick={() => go(`/calendar/day/${dayAt(i.starts_at, zone)}`)}>
            Show the day
          </Button>
        </Stack>
      </CardContent>
    </Card>
  );
}

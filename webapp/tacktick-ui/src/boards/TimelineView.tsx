import { addDays, addMonths, daysBetween } from "@twodb/app-kit";
import { Button, EmptyState, IconButton, Select, Spacer, Stack, Text, Timeline, Toolbar } from "@twodb/blocks";
import { ChartGantt, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { useSearchParams } from "react-router";
import type { BoardSetup } from "../api/tacktick.ts";
import { spanOf } from "../lib/days.ts";
import { fits, toFilter, type View } from "../lib/filter.ts";
import { isClosed } from "../lib/words.ts";
import { nameOf } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { Failed } from "../parts/Failed.tsx";
import { useBeside } from "../parts/nav.ts";
import { useDay } from "./CalendarView.tsx";

/** Tickets with their days as bars. */
export function TimelineView({ setup, view }: { setup: BoardSetup; view: View }) {
  const { today, weekStarts, show } = useTacktick();
  const { openTicket } = useBeside();
  const [day, go] = useDay();
  const [query, setQuery] = useSearchParams();
  const long = query.get("range") === "year";
  const months = long ? 12 : 3;
  const first = addMonths(day.slice(0, 8) + "01", long ? -2 : -1);
  const count = daysBetween(first, addMonths(first, months));
  const last = addDays(first, count - 1);
  const all = useRead("tickets", "tacktick.ticket.between", { board: setup.board.id, first, last });
  const filter = useMemo(() => toFilter(view, today, weekStarts), [view, today, weekStarts]);
  const rows = (all.data ?? [])
    .filter((t) => fits(t, filter))
    .map((t) => ({ t, span: spanOf(t)! }))
    .sort((a, b) => (a.span[0] < b.span[0] ? -1 : a.span[0] > b.span[0] ? 1 : a.span[1] < b.span[1] ? -1 : 1));
  const color = (id: string) => setup.statuses.find((s) => s.id === id)?.color ?? "#71717a";
  const days = Array.from({ length: count }, (_, i) => addDays(first, i));
  return (
    <>
      <Toolbar label="Time">
        <Button variant="control" size="compact" onClick={() => go(today)}>
          Today
        </Button>
        <IconButton label="Earlier" size="lg" onClick={() => go(addMonths(day.slice(0, 8) + "01", -months + 1))}>
          <ChevronLeft />
        </IconButton>
        <IconButton label="Later" size="lg" onClick={() => go(addMonths(day.slice(0, 8) + "01", months - 1))}>
          <ChevronRight />
        </IconButton>
        <Spacer />
        {all.isPending ? <Text variant="caption">Loading…</Text> : null}
        <Select
          aria-label="How much time"
          size="compact"
          span="sm"
          value={long ? "year" : "quarter"}
          onValueChange={(v) => setQuery((q) => {
            const next = new URLSearchParams(q);
            if (v === "year") next.set("range", v);
            else next.delete("range");
            return next;
          })}
          options={[{ value: "quarter", label: "3 months" }, { value: "year", label: "A year" }]}
        />
      </Toolbar>
      {all.error && !all.data ? (
        <Failed of={all} />
      ) : all.data && !rows.length ? (
        <Stack grow>
          <EmptyState size="fill" icon={<ChartGantt />} title="No tickets with days here" description="Give tickets a start or a due day, and they are shown along the time." />
        </Stack>
      ) : (
        <Timeline
          label={`Timeline of ${setup.board.name}`}
          size={long ? "narrow" : "wide"}
          days={days.map((d) => ({ id: d, name: show.day(d), weekday: !long || d.endsWith("-01") || d.endsWith("-15") ? show.weekday(d) : "", number: String(Number(d.slice(8))), today: d === today }))}
          parts={Array.from({ length: months }, (_, i) => ((m) => ({ at: daysBetween(first, m), name: show.month(m) }))(addMonths(first, i)))}
          rows={rows.map(({ t, span: [a, b] }) => ({
            id: t.ticket.id, name: nameOf(t), title: t.ticket.title, color: color(t.ticket.status_id), look: isClosed(t.kind) ? "declined" : "normal", from: daysBetween(first, a), to: daysBetween(first, b),
            about: a === b ? show.shortDay(a) : `${show.shortDay(a)} to ${show.shortDay(b)}`,
          }))}
          onOpen={(id) => ((x) => x && openTicket(x.t))(rows.find((x) => x.t.ticket.id === id))}
        />
      )}
    </>
  );
}

import { addMonths, isDay } from "@twodb/app-kit";
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, IconButton, MonthGrid, OpenRow, OpenRows, SplitView, Spacer, Stack, Text, Toolbar } from "@twodb/blocks";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { BoardSetup, TicketInfo } from "../api/tacktick.ts";
import { monthDays, spanOf } from "../lib/days.ts";
import { fits, toFilter, type View } from "../lib/filter.ts";
import { isClosed } from "../lib/words.ts";
import { useAdded } from "../parts/added.ts";
import { nameOf } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { useBeside } from "../parts/nav.ts";
import { QuickAdd } from "../parts/QuickAdd.tsx";
import { Failed } from "../parts/Failed.tsx";
import { useDetail } from "../ticket/Beside.tsx";

/** The day in the address, such as `?day=2026-12-24`. Without one, it is today. */
export function useDay(): [string, (d: string) => void] {
  const { today } = useTacktick();
  const [query, setQuery] = useSearchParams();
  const asked = query.get("day") ?? "";
  const go = (d: string) => setQuery((q) => {
    const next = new URLSearchParams(q);
    if (d === today) next.delete("day");
    else next.set("day", d);
    return next;
  });
  return [isDay(asked) ? asked : today, go];
}

/** Tickets by day: those of one board, or of all in the selected spaces. */
export function CalendarView({ setup, view }: { setup?: BoardSetup; view?: View }) {
  const { start, today, weekStarts, show } = useTacktick();
  const { openTicket } = useBeside();
  const [day, go] = useDay();
  const [open, setOpen] = useState<string>();
  const days = monthDays(day, weekStarts);
  const [first, last] = [days[0]!, days.at(-1)!];
  const all = useRead("tickets", "tacktick.ticket.between", { board: setup?.board.id ?? null, first, last });
  const filter = useMemo(() => view && toFilter(view, today, weekStarts), [view, today, weekStarts]);
  const tickets = (all.data ?? []).filter((t) => !filter || fits(t, filter)).map((t) => ({ t, span: spanOf(t)! }));
  const on = (d: string) => tickets.filter(({ span: [a, b] }) => a <= d && d <= b).map((x) => x.t);
  const color = (board: string, status: string) => {
    const s = setup ?? start.boards.find((b) => b.board.id === board);
    // On one board, the status is more interesting than the board.
    return (setup ? s?.statuses.find((x) => x.id === status)?.color : s?.board.color) ?? "#71717a";
  };
  return (
    <Stack grow fill>
      <Toolbar label="Month">
        <Button variant="control" size="compact" onClick={() => go(today)}>
          Today
        </Button>
        <IconButton label="Earlier month" size="lg" onClick={() => go(addMonths(day.slice(0, 8) + "01", -1))}>
          <ChevronLeft />
        </IconButton>
        <IconButton label="Later month" size="lg" onClick={() => go(addMonths(day.slice(0, 8) + "01", 1))}>
          <ChevronRight />
        </IconButton>
        <Text as="h2" variant="heading">{show.month(day)}</Text>
        <Spacer />
        {all.isPending ? <Text variant="caption">Loading…</Text> : null}
      </Toolbar>
      {all.error && !all.data ? (
        <Failed of={all} />
      ) : (
        <MonthGrid
          nouns={["ticket", "tickets"]}
          days={days.map((d) => ({
            id: d,
            name: show.day(d),
            weekday: show.weekday(d),
            number: String(Number(d.slice(8))),
            today: d === today,
            outside: d.slice(0, 7) !== day.slice(0, 7),
            events: on(d).map((t) => ({ id: t.ticket.id, title: t.ticket.title, color: color(t.ticket.board_id, t.ticket.status_id), look: isClosed(t.kind) ? "declined" : "normal", time: d === t.ticket.due_on ? (t.ticket.due_time ?? undefined) : undefined })),
          }))}
          onOpen={(id) => ((x) => x && openTicket(x.t))(tickets.find((x) => x.t.ticket.id === id))}
          onDay={(i) => setOpen(days[i])}
        />
      )}
      {open ? <DayDialog day={open} setup={setup} tickets={on(open)} onClose={() => setOpen(undefined)} /> : null}
    </Stack>
  );
}

/** What is on one day, and one line for more. On a phone it is the only way to see more than dots. */
function DayDialog({ day, setup, tickets, onClose }: { day: string; setup?: BoardSetup; tickets: TicketInfo[]; onClose: () => void }) {
  const { show, boards } = useTacktick();
  const { openTicket } = useBeside();
  const added = useAdded();
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>{show.day(day)}</DialogTitle>
        </DialogHeader>
        {setup?.board.archived || !boards.length ? null : <QuickAdd board={setup?.board.id} usual={{ kind: "day", text: day }} onDone={added} />}
        {tickets.length ? (
          <OpenRows label="Tickets">
            {tickets.map((t) => (
              <OpenRow
                key={t.ticket.id}
                title={t.ticket.title}
                description={`${nameOf(t)} · ${t.status}`}
                time={day === t.ticket.due_on ? (t.ticket.due_time ?? undefined) : undefined}
                onOpen={() => {
                  onClose();
                  openTicket(t);
                }}
              />
            ))}
          </OpenRows>
        ) : (
          <Text variant="muted">Nothing on this day.</Text>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** `/calendar`: all boards by day. */
export function CalendarPage() {
  return <SplitView width="rest" detail={useDetail()} list={<CalendarView />} />;
}

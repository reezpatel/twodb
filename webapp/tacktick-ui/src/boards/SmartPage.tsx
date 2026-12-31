import { dayAt } from "@twodb/app-kit";
import { Button, EmptyState, SplitView, Stack, Toolbar } from "@twodb/blocks";
import { CircleCheck, ListChecks } from "lucide-react";
import { useMemo } from "react";
import { byDay } from "../lib/days.ts";
import { useTacktick } from "../parts/context.tsx";
import { useLists } from "../parts/lists.ts";
import { QuickAdd } from "../parts/QuickAdd.tsx";
import { useAdded } from "../parts/added.ts";
import { useDetail } from "../ticket/Beside.tsx";
import { SelectedBar, useSelection } from "./Selected.tsx";
import { TicketList } from "./TicketList.tsx";

export const LISTS: Record<string, { name: string; empty: string; usual?: { kind: "day" | "assignee"; text: string } }> = {
  today: { name: "Today", empty: "Nothing is due today.", usual: { kind: "day", text: "today" } },
  tomorrow: { name: "Tomorrow", empty: "Nothing is due tomorrow.", usual: { kind: "day", text: "tomorrow" } },
  week: { name: "This week", empty: "Nothing is due this week." },
  month: { name: "This month", empty: "Nothing is due this month." },
  open: { name: "All open", empty: "Nothing is open." },
  mine: { name: "Mine", empty: "Nothing is assigned to you.", usual: { kind: "assignee", text: "@me" } },
  closed: { name: "Closed", empty: "Nothing was closed yet." },
};

/** A list over all boards of the selected spaces. */
export function SmartPage({ list }: { list: string }) {
  const { today, day, zone, boards } = useTacktick();
  const about = LISTS[list]!;
  const [all] = useLists([{ smart: list, today }]);
  const { tickets, more, loadMore, loading, error, again } = all!;
  const closed = list === "closed";
  const parts = useMemo(() => {
    const days = closed ? byDay(tickets, today, day, (t) => (t.ticket.closed_at ? dayAt(t.ticket.closed_at, zone) : null), false) : byDay(tickets, today, day);
    return days.map((p, i) => ({ id: p.id, title: p.title, late: p.late, tickets: p.items, more: more && i === days.length - 1, loadMore }));
  }, [tickets, today, day, zone, closed, more, loadMore]);
  const selection = useSelection(tickets);
  const added = useAdded();
  return (
    <SplitView
      width="rest"
      detail={useDetail()}
      list={
        <Stack grow fill>
          {closed || !boards.length ? null : (
            <Stack padding="sm" divider="bottom">
              <QuickAdd key={list} usual={about.usual} onDone={added} />
            </Stack>
          )}
          {selection.on ? (
            <SelectedBar of={selection} all={tickets} />
          ) : tickets.length ? (
            <Toolbar label="List">
              <Button variant="quiet" size="compact" onClick={selection.begin}>
                <ListChecks /> Select
              </Button>
            </Toolbar>
          ) : null}
          <TicketList label={about.name} parts={parts} loading={loading} error={error} again={again} selection={selection} showStatus wholePage empty={<EmptyState size="fill" icon={<CircleCheck />} title={about.empty} />} />
        </Stack>
      }
    />
  );
}

import { messageOf, newId, TextDialog } from "@twodb/app-kit";
import { Alert, BoardCard, ColumnsBoard, IconButton, Stack, Text } from "@twodb/blocks";
import { Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { BoardSetup, StatusRow, TicketInfo } from "../api/tacktick.ts";
import { toFilter, type View } from "../lib/filter.ts";
import { values } from "../lib/tickets.ts";
import { howMany, isClosed, totals } from "../lib/words.ts";
import { nameOf, useChange } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { useLists } from "../parts/lists.ts";
import { useBeside } from "../parts/nav.ts";
import { Due, Labels, Marks, typeIcon, Who } from "../parts/show.tsx";
import { TicketMenu } from "../parts/TicketMenu.tsx";

/** The board as columns, one for each status. */
export function ColumnsView({ setup, view }: { setup: BoardSetup; view: View }) {
  const { host, today, weekStarts } = useTacktick();
  const { change, place } = useChange();
  const { ticket: open, openTicket } = useBeside();
  const [adding, setAdding] = useState<StatusRow>();
  const { archived } = setup.board;
  const filter = useMemo(() => toFilter(view, today, weekStarts, true), [view, today, weekStarts]);
  const statuses = setup.statuses.filter((s) => (!view.status.length || view.status.includes(s.id)) && (!filter.kinds.length || filter.kinds.includes(s.kind)));
  const lists = useLists(statuses.map((s) => ({ board: setup.board.id, filter: { ...filter, status: [s.id] }, sort: view.sort })));
  const byId = new Map<string, { t: TicketInfo; among: string[] }>();
  for (const l of lists) {
    const among = l.tickets.map((t) => t.ticket.id as string);
    for (const t of l.tickets) byId.set(t.ticket.id, { t, among });
  }
  const own = view.sort === "place";
  const move = (id: string, column: string, behind: string | null) => {
    const t = byId.get(id)?.t;
    const status = statuses.find((s) => s.id === column);
    if (!t || !status) return;
    if (own) void place(t, status, behind);
    else if (t.ticket.status_id !== column) void change([t], { status: column }, { setup });
  };
  const nearEnd = useCallback((column: string) => lists[statuses.findIndex((s) => s.id === column)]?.loadMore(), [lists, statuses]);
  const failed = lists.find((l) => l.error);
  return (
    <>
      {failed ? (
        <Stack padding="md">
          <Alert tone="danger" icon action={{ label: "Try again", onClick: () => lists.forEach((l) => l.error && l.again()) }}>
            {messageOf(failed.error)}
          </Alert>
        </Stack>
      ) : null}
      <ColumnsBoard
        label={setup.board.name}
        onMove={archived || view.archived ? undefined : move}
        onNearEnd={nearEnd}
        nameOf={(id) => byId.get(id)?.t.ticket.title ?? ""}
        columns={statuses.map((s, i) => {
          const l = lists[i]!;
          const sum = totals(l.tickets.map((t) => t.ticket), setup.board);
          return {
            id: s.id,
            name: s.name,
            color: s.color,
            count: l.loading ? "" : howMany(l.tickets.length, l.more),
            total: sum && l.more ? `At least ${sum}` : sum,
            cards: l.tickets.map((t) => t.ticket.id),
            action:
              archived || view.archived ? null : (
                <IconButton label={`New ticket in ${s.name}`} onClick={() => setAdding(s)}>
                  <Plus />
                </IconButton>
              ),
            footer: l.loading ? <Text variant="caption">Loading…</Text> : l.more ? <Text variant="caption">Loading more…</Text> : !l.tickets.length && !l.error ? <Text variant="caption">Nothing here</Text> : null,
          };
        })}
      >
        {(id) => {
          const { t, among } = byId.get(id)!;
          const type = setup.types.find((x) => x.id === t.ticket.type_id);
          return (
            <BoardCard
              title={t.ticket.title}
              name={nameOf(t)}
              icon={type ? typeIcon(type) : null}
              done={isClosed(t.kind)}
              active={t.name === open || t.ticket.id === open}
              tags={t.labels.length ? <Labels of={t} setup={setup} /> : null}
              marks={<><Due of={t} /><Marks of={t} setup={setup} /></>}
              end={<Who of={t} />}
              menu={<TicketMenu of={t} setup={setup} among={own ? among : undefined} />}
              onOpen={() => openTicket(t)}
            />
          );
        }}
      </ColumnsBoard>
      {adding ? (
        <TextDialog
          title={`New ticket in ${adding.name}`}
          label="Title"
          submit="Create"
          areas={["tickets"]}
          run={(title) => host.call("tacktick.ticket.create", { id: newId<"TicketRow">(), board: setup.board.id, title, values: values({ status: adding.id }), items: [] })}
          onClose={() => setAdding(undefined)}
        />
      ) : null}
    </>
  );
}

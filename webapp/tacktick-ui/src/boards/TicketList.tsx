import { messageOf, useKeys } from "@twodb/app-kit";
import { Alert, Button, Stack, TASK_GROUP_HEIGHT, TASK_ROW_HEIGHT, TaskGroup, TaskRow, Text, VirtualList } from "@twodb/blocks";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import type { TicketInfo } from "../api/tacktick.ts";
import { howMany, isClosed } from "../lib/words.ts";
import { nameOf, useChange } from "../parts/change.ts";
import { useSetup } from "../parts/context.tsx";
import { useBeside } from "../parts/nav.ts";
import { useNavigate } from "../parts/router.ts";
import { Due, Labels, Marks, typeIcon, Who } from "../parts/show.tsx";
import { TodoRow } from "../parts/TodoRow.tsx";
import { TicketMenu } from "../parts/TicketMenu.tsx";

export interface ListPart {
  id: string;
  /** Without one, there is no line above its tickets. */
  title?: string;
  late?: boolean;
  tickets: TicketInfo[];
  more: boolean;
  loadMore?: () => void;
}
export interface Selection {
  ids: Set<string>;
  /** Instead of the round box for "done". */
  on: boolean;
  toggle: (all: TicketInfo[], on: boolean) => void;
}
type Line = { kind: "title"; part: ListPart } | { kind: "ticket"; t: TicketInfo; part: ListPart } | { kind: "more"; part: ListPart };

/** Tickets below each other, in parts with a title. */
export function TicketList({ label, parts, loading, error, again, empty, selection, ownOrder, showStatus, wholePage }: { label: string; parts: ListPart[]; loading: boolean; error?: unknown; again: () => void; empty: ReactNode; selection?: Selection; ownOrder?: boolean; showStatus?: boolean; wholePage?: boolean }) {
  const { ticket, openTicket, open } = useBeside();
  const openFull = useNavigate();
  const { finish } = useChange();
  const [at, setAt] = useState<string>();
  const [from, setFrom] = useState<string>();
  const lines = useMemo(
    () => parts.filter((p) => p.tickets.length).flatMap((part): Line[] => [...(part.title ? [{ kind: "title" as const, part }] : []), ...part.tickets.map((t) => ({ kind: "ticket" as const, t, part })), ...(part.more ? [{ kind: "more" as const, part }] : [])]),
    [parts],
  );
  const tickets = useMemo(() => lines.flatMap((l) => (l.kind === "ticket" ? [l.t] : [])), [lines]);
  const height = useCallback((i: number) => (lines[i]?.kind === "ticket" ? TASK_ROW_HEIGHT : TASK_GROUP_HEIGHT), [lines]);
  const is = (t: TicketInfo) => !wholePage && (t.name === ticket || t.ticket.id === ticket);
  const shown = at ?? tickets.find(is)?.ticket.id;
  const current = tickets.find((t) => t.ticket.id === shown);

  const go = (by: 1 | -1) => {
    const i = tickets.findIndex((t) => t.ticket.id === shown);
    const next = tickets[i < 0 ? 0 : Math.max(0, Math.min(tickets.length - 1, i + by))];
    if (!next) return false;
    setAt(next.ticket.id);
    // Whoever reads one after the other sees the next one.
    if (ticket) openTicket(next);
  };
  const setup = useSetup(current?.ticket.board_id);
  useKeys({
    j: () => go(1),
    k: () => go(-1),
    Enter: () => { if (current) wholePage ? openFull(nameOf(current)) : openTicket(current); },
    e: () => (current && setup && !setup.board.archived ? void finish(current, setup, !isClosed(current.kind)) : false),
    x: () => (current && selection ? selection.toggle([current], !selection.ids.has(current.ticket.id)) : false),
    Escape: () => (ticket ? open(null) : false),
  });
  const select = (t: TicketInfo, on: boolean, range: boolean) => {
    const [a, b] = [tickets.findIndex((x) => x.ticket.id === from), tickets.indexOf(t)];
    selection?.toggle(range && a >= 0 ? tickets.slice(Math.min(a, b), Math.max(a, b) + 1) : [t], on);
    setFrom(t.ticket.id);
  };
  const last = parts.findLast((p) => p.more && p.tickets.length);
  const nearEnd = useCallback(() => last?.loadMore?.(), [last]);

  if (error)
    return (
      <Stack padding="md">
        <Alert tone="danger" icon action={{ label: "Try again", onClick: again }}>
          {messageOf(error)}
        </Alert>
      </Stack>
    );
  if (!lines.length) return loading ? <Stack padding="md"><Text variant="muted">Loading…</Text></Stack> : <>{empty}</>;
  return (
    <VirtualList
      label={label}
      count={lines.length}
      rowHeight={height}
      current={current ? lines.findIndex((l) => l.kind === "ticket" && l.t === current) : undefined}
      keyOf={(i) => ((l) => (l.kind === "ticket" ? l.t.ticket.id : `${l.kind} ${l.part.id}`))(lines[i]!)}
      onNearEnd={nearEnd}
    >
      {(i) => {
        const l = lines[i]!;
        if (l.kind === "title") return <TaskGroup title={l.part.title!} count={howMany(l.part.tickets.length, l.part.more)} tone={l.part.late ? "danger" : "normal"} />;
        if (l.kind === "more")
          return (
            <Stack align="center" justify="center" fill>
              <Button variant="quiet" size="sm" onClick={l.part.loadMore}>
                Show more
              </Button>
            </Stack>
          );
        return (
          <TicketRow
            of={l.t}
            active={is(l.t)}
            current={l.t.ticket.id === at}
            onOpen={() => {
              setAt(l.t.ticket.id);
              if (wholePage) openFull(nameOf(l.t)); else openTicket(l.t);
            }}
            among={ownOrder ? l.part.tickets : undefined}
            showStatus={showStatus}
            selected={selection?.ids.has(l.t.ticket.id)}
            onSelect={selection?.on ? (on, range) => select(l.t, on, range) : undefined}
          />
        );
      }}
    </VirtualList>
  );
}

interface RowProps {
  of: TicketInfo;
  onOpen: () => void;
  active?: boolean;
  current?: boolean;
  among?: TicketInfo[];
  wholePage?: boolean;
  showStatus?: boolean;
  selected?: boolean;
  onSelect?: (on: boolean, range: boolean) => void;
}
export function TicketRow({ of: t, onOpen, active, current, among, showStatus, selected, onSelect }: RowProps) {
  const setup = useSetup(t.ticket.board_id);
  const { finish } = useChange();
  const type = setup?.types.find((x) => x.id === t.ticket.type_id);
  const task = setup?.board.mode !== "todo";
  if (setup && !task) return <TodoRow of={t} setup={setup} onOpen={onOpen} active={active} current={current} onSelect={onSelect} selected={selected} />;
  return (
    <TaskRow
      title={t.ticket.title}
      name={nameOf(t)}
      icon={type ? typeIcon(type) : null}
      done={isClosed(t.kind)}
      onDone={setup && !setup.board.archived ? (done) => void finish(t, setup, done) : undefined}
      onSelect={onSelect}
      selected={selected}
      state={showStatus && task ? t.status : undefined}
      marks={<Marks of={t} setup={setup} />}
      tags={<Labels of={t} setup={setup} />}
      when={<Due of={t} />}
      end={<Who of={t} />}
      menu={<TicketMenu of={t} setup={setup} among={among?.map((x) => x.ticket.id)} />}
      active={active}
      current={current}
      onOpen={onOpen}
    />
  );
}

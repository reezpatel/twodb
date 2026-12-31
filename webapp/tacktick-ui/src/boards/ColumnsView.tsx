import { messageOf, newId, TextDialog } from "@twodb/app-kit";
import { Alert, Stack, TaskBoard, type TaskBoardColumn, type TaskBoardTask } from "@twodb/blocks";
import { useMemo, useState } from "react";
import type { BoardSetup, StatusRow, TicketInfo } from "../api/tacktick.ts";
import { toFilter, type View } from "../lib/filter.ts";
import { values } from "../lib/tickets.ts";
import { isClosed } from "../lib/words.ts";
import { nameOf, useChange } from "../parts/change.ts";
import { useTacktick } from "../parts/context.tsx";
import { useLists } from "../parts/lists.ts";
import { useNavigate } from "../parts/router.ts";
import { Due } from "../parts/show.tsx";

const toneOf = (kind: string) => kind === "done" ? "success" as const : kind === "doing" ? "info" as const : kind === "cancelled" ? "danger" as const : "neutral" as const;

/** The board as shared task cards, one column for each status. */
export function ColumnsView({ setup, view }: { setup: BoardSetup; view: View }) {
  const { host, today, weekStarts, nameOf: person } = useTacktick();
  const { change, place } = useChange();
  const navigate = useNavigate();
  const [adding, setAdding] = useState<StatusRow>();
  const { archived } = setup.board;
  const filter = useMemo(() => toFilter(view, today, weekStarts, true), [view, today, weekStarts]);
  const statuses = setup.statuses.filter((s) => (!view.status.length || view.status.includes(s.id)) && (!filter.kinds.length || filter.kinds.includes(s.kind)));
  const lists = useLists(statuses.map((s) => ({ board: setup.board.id, filter: { ...filter, status: [s.id] }, sort: view.sort })));
  const byId = new Map<string, TicketInfo>();
  for (const l of lists) for (const t of l.tickets) byId.set(t.ticket.id, t);
  const own = view.sort === "place";
  const columns: TaskBoardColumn[] = statuses.map((s, i) => ({
    id: s.id,
    title: s.name,
    tone: toneOf(s.kind),
    tasks: lists[i]!.tickets.map((t): TaskBoardTask => ({
      id: t.ticket.id,
      key: nameOf(t),
      title: t.ticket.title,
      description: t.ticket.description,
      priority: t.ticket.priority && ["low", "medium", "high", "urgent"].includes(t.ticket.priority) ? t.ticket.priority as "low" | "medium" | "high" | "urgent" : "none",
      labels: setup.labels.filter((label) => t.labels.includes(label.id)).map((label) => ({ id: label.id, name: label.name })),
      assignees: t.ticket.assignee_id ? [{ name: person(t.ticket.assignee_id) }] : [],
      dueDate: <Due of={t} />,
      size: t.ticket.size ?? (t.ticket.points === null ? undefined : `${t.ticket.points} pt`),
      done: isClosed(t.kind),
      disabled: archived || view.archived,
    })),
  }));
  const failed = lists.find((l) => l.error);
  return (
    <>
      {failed ? <Stack padding="md"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => lists.forEach((l) => l.error && l.again()) }}>{messageOf(failed.error)}</Alert></Stack> : null}
      <TaskBoard
        label={setup.board.name}
        columns={columns}
        onTaskMove={archived || view.archived ? undefined : ({ taskId, to, index }) => {
          const t = byId.get(String(taskId));
          const status = statuses.find((s) => s.id === to);
          if (!t || !status) return;
          if (own) {
            const without = columns.find((column) => column.id === to)?.tasks.filter((task) => task.id !== taskId) ?? [];
            void place(t, status, (without[index]?.id as string | undefined) ?? null);
          } else if (t.ticket.status_id !== to) void change([t], { status: to }, { setup });
        }}
        onTaskOpen={(task) => { const t = byId.get(String(task.id)); if (t) void navigate("/" + nameOf(t)); }}
        onAddTask={archived || view.archived ? undefined : (id) => setAdding(statuses.find((s) => s.id === id))}
        empty="Nothing here"
      />
      {adding ? <TextDialog
        title={`New ticket in ${adding.name}`}
        label="Title"
        submit="Create"
        areas={["tickets"]}
        run={(title) => host.call("tacktick.ticket.create", { id: newId<"TicketRow">(), board: setup.board.id, title, values: values({ status: adding.id }), items: [] })}
        onClose={() => setAdding(undefined)}
      /> : null}
    </>
  );
}

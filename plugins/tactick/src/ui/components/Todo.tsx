import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EmptyState, PageToolbar, QuickAddInput, TaskCheck, TaskRow, type QuickAddChip, type TaskRowData } from "@twodb/blocks";
import { formatDate, today } from "../lib/format";
import { completeTicket } from "../lib/queries";
import { createTodo, parseTodo } from "../lib/todo";
import { describeRecurrence } from "../lib/quick-add";
import type { Board, BoardConfig, Ticket } from "../lib/types";

export function TodoQuickAdd({ board, config, parentId, onCreated }: { board: Board; config: BoardConfig; parentId?: string; onCreated?: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const qc = useQueryClient();
  const parsed = useMemo(() => parseTodo(value), [value]);
  const chips: QuickAddChip[] = [
    ...(parsed.dueDate ? [{ key: "date", text: formatDate(parsed.dueDate), tone: "info" as const }] : []),
    ...(parsed.priority ? [{ key: "priority", text: parsed.priority, tone: "warning" as const }] : []),
    ...parsed.tags.map((tag) => ({ key: `tag-${tag}`, text: `#${tag}`, tone: "success" as const })),
    ...(parsed.recurrenceRule ? [{ key: "repeat", text: describeRecurrence(parsed.recurrenceRule) ?? "Repeats", tone: "neutral" as const }] : []),
  ];
  const submit = async () => {
    if (!parsed.title || busy) return;
    setBusy(true);
    setError("");
    try {
      await createTodo(board.prefix, config, value, parentId);
      setValue("");
      await qc.invalidateQueries({ queryKey: ["tactick"] });
      onCreated?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create ticket");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <QuickAddInput
        value={value}
        onChange={setValue}
        onSubmit={() => void submit()}
        busy={busy}
        chips={chips}
        placeholder={parentId ? "Add a sub-ticket…" : "Add a todo…"}
        help="Try “Review plan tomorrow !! #design every week”. Dates use the ticket due date."
      />
      {error ? <p className="px-5 pb-2 text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

export function toTodoRow(ticket: Ticket, config: BoardConfig): TaskRowData {
  return {
    id: ticket.id,
    title: ticket.title,
    done: config.statuses.some((status) => status.id === ticket.statusId && ["done", "canceled"].includes(status.category)),
    priority: ticket.priority ?? "none",
    due: ticket.dueDate ? formatDate(ticket.dueDate) : undefined,
    overdue: !!ticket.dueDate && ticket.dueDate < today() && !config.statuses.some((s) => s.id === ticket.statusId && ["done", "canceled"].includes(s.category)),
    recurrence: describeRecurrence(ticket.recurrenceRule) ?? undefined,
    checklist: ticket.subtaskCount ? { done: ticket.subtaskDoneCount, total: ticket.subtaskCount } : undefined,
    tags: ticket.labelIds.map((id) => config.labels.find((label) => label.id === id)?.name).filter((name): name is string => !!name),
  };
}

export function TodoList({ tickets, board, config, onOpen }: { tickets: Ticket[]; board: Board; config: BoardConfig; onOpen: (ticket: Ticket) => void }) {
  const qc = useQueryClient();
  const complete = async (ticket: Ticket) => {
    const done = config.statuses.some((status) => status.id === ticket.statusId && ["done", "canceled"].includes(status.category));
    await completeTicket(ticket.id, !done);
    await qc.invalidateQueries({ queryKey: ["tactick"] });
  };
  if (!tickets.length) return <EmptyState title="Nothing here yet" description="Add a todo above. Use #labels, !priority, dates and recurrence in the title." />;
  return (
    <div className="flex flex-col px-2">
      {tickets.map((ticket) => (
        <div key={ticket.id} className="flex items-center gap-2 border-b border-outline/60">
          <div className="min-w-0 flex-1">
            <TaskRow task={toTodoRow(ticket, config)} onOpen={() => onOpen(ticket)} onToggle={() => void complete(ticket)} />
          </div>
        </div>
      ))}
    </div>
  );
}

import { TaskRow as TaskRowView, type TaskRowData } from "@twodb/blocks";
import type { Task } from "../lib/twoodoo-client";
import { describeRecurrence, formatDue } from "../lib/quick-add";
import { isOverdue } from "../lib/dates";

export function toTaskRowData(task: Task): TaskRowData {
  return {
    id: task.id,
    title: task.title,
    done: task.status === "done",
    priority: task.priority,
    due: formatDue(task.startAt, task.endAt, task.allDay) || undefined,
    overdue: isOverdue(task.startAt, task.status),
    recurrence: task.recurrenceRule ? (describeRecurrence(task.recurrenceRule) ?? undefined) : undefined,
    checklist: { done: task.checklistDone, total: task.checklistTotal },
    tags: task.tags.map((t) => t.name),
  };
}

/** Thin adapter: Task → blocks TaskRow. */
export function TaskRow(props: { task: Task; active: boolean; onOpen: () => void; onToggle: () => void; compact?: boolean }) {
  return <TaskRowView task={toTaskRowData(props.task)} active={props.active} compact={props.compact} onOpen={props.onOpen} onToggle={props.onToggle} />;
}

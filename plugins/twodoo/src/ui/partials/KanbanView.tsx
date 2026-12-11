import { KanbanBoard, type KanbanColumnData } from "@twodb/blocks";
import { useTwoDoo } from "../lib/twoodoo-context";
import type { Task } from "../lib/twoodoo-client";

/**
 * Kanban board for a list (or any task set): columns = Todo / In Progress /
 * Done approximation driven by completion + presence of an active time
 * window. Drag between columns updates the task (complete / open).
 */
const COLUMNS = [
  { key: "todo", label: "To Do" },
  { key: "doing", label: "In Progress" },
  { key: "done", label: "Done" },
] as const;

type ColumnKey = (typeof COLUMNS)[number]["key"];

function columnOf(task: Task): ColumnKey {
  if (task.status === "done") return "done";
  const now = Date.now();
  if (task.startAt && task.endAt && new Date(task.endAt).getTime() > now && new Date(task.startAt).getTime() <= now) return "doing";
  if (task.checklistTotal > 0 && task.checklistDone > 0) return "doing";
  return "todo";
}

export function KanbanView(props: { title: string }) {
  const app = useTwoDoo();

  const columns: KanbanColumnData[] = COLUMNS.map((col) => ({
    key: col.key,
    label: col.label,
    cards: app.tasks
      .filter((t) => t.status !== "trashed" && columnOf(t) === col.key)
      .map((t) => ({ id: t.id, title: t.title, done: t.status === "done", priority: t.priority, checklist: { done: t.checklistDone, total: t.checklistTotal } })),
  }));

  const move = async (taskId: string, column: string) => {
    const task = app.tasks.find((t) => t.id === taskId);
    if (!task || columnOf(task) === column) return;
    if (column === "done") await app.toggleTask(task);
    else if (task.status === "done") await app.toggleTask(task);
    // todo ↔ doing is presentation-only for now (time-window derived)
  };

  return (
    <KanbanBoard
      title={props.title}
      columns={columns}
      onOpenCard={(id) => app.setActiveTaskId(id)}
      onMoveCard={(id, col) => void move(id, col)}
      onSwitchToList={() => app.setView({ kind: "list", listId: (app.view as { listId: string }).listId })}
    />
  );
}

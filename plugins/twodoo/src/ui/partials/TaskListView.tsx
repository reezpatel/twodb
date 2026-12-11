import { Badge, EmptyState, PageToolbar, Page, Stack, Text, IconButton } from "@twodb/blocks";
import { CheckCircle2, RotateCcw, Trash2, X } from "lucide-react";
import { useTwoDoo } from "../lib/twoodoo-context";
import { TaskRow } from "./TaskRow";

/**
 * Task list (list view / smart view / board view / tag view all render
 * through this): quick-add targeted at the list, grouped rows, completed
 * collapsed at the bottom.
 */
export function TaskListView(props: { title: string; subtitle?: string; quickAddListId?: string | null }) {
  const app = useTwoDoo();
  const open = app.tasks.filter((t) => t.status === "open" && !t.parentId);
  const done = app.tasks.filter((t) => t.status === "done" && !t.parentId);

  const renderRow = (task: (typeof open)[number]) => (
    <TaskRow
      key={task.id}
      task={task}
      active={app.activeTaskId === task.id}
      onOpen={() => app.setActiveTaskId(app.activeTaskId === task.id ? null : task.id)}
      onToggle={() => void app.toggleTask(task)}
    />
  );

  return (
    <Page width="narrow" padding="md">
      <PageToolbar sticky={false} title={props.title} subtitle={props.subtitle} actions={<Text as="span" variant="mono">{open.length}</Text>} />

      {app.tasks.length === 0 && app.loading && <EmptyState size="sm" title="Loading…" />}
      {app.tasks.length === 0 && !app.loading && <EmptyState title="Nothing here yet" />}

      <Stack>{open.map(renderRow)}</Stack>

      {done.length > 0 && (
        <Stack gap="xs">
          <Badge icon={<CheckCircle2 />}>Completed · {done.length}</Badge>
          <Stack>{done.map(renderRow)}</Stack>
        </Stack>
      )}
    </Page>
  );
}

/** Trash view (smart=all&status=trashed is a dedicated rendering). */
export function TrashView() {
  const app = useTwoDoo();
  return (
    <Page width="narrow" padding="md">
      <PageToolbar sticky={false} title="Trash" subtitle={`${app.tasks.length} trashed tasks`} />
      {app.tasks.length === 0 && <EmptyState title="Trash is empty" />}
      <Stack>
        {app.tasks.map((task) => (
          <Stack key={task.id} direction="row" align="center" gap="sm">
            <Trash2 className="size-3.5 shrink-0 text-ink-muted/50" />
            <Text as="span" variant="muted" truncate grow>
              {task.title}
            </Text>
            <IconButton label="Restore" size="sm" onClick={() => void app.restoreTask(task.id)}>
              <RotateCcw />
            </IconButton>
            <IconButton label="Delete forever" variant="danger" size="sm" onClick={() => void app.deleteTaskForever(task.id)}>
              <X />
            </IconButton>
          </Stack>
        ))}
      </Stack>
    </Page>
  );
}

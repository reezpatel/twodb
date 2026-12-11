import { useEffect, useState } from "react";
import {
  ChecklistEditor,
  Input,
  PriorityFlag,
  PriorityPicker,
  TaskCheck,
  TaskDetailShell,
  TaskMetaRow,
  Textarea,
  Badge,
  Stack,
  Button,
  Text,
} from "@twodb/blocks";
import { RichTextEditor } from "@twodb/editor";
import { ChevronDown, Flag, Hash, Repeat, Trash2 } from "lucide-react";
import { useTwoDoo } from "../lib/twoodoo-context";
import { describeRecurrence } from "../lib/quick-add";
import type { Task } from "../lib/twoodoo-client";

/**
 * Right-hand detail panel for the selected task: title, TipTap description,
 * checklist subtasks, dates, priority, tags. Auto-saves with debounce.
 */
export function TaskDetailPanel(props: { task: Task; onClose: () => void }) {
  const app = useTwoDoo();
  const { task } = props;
  const [title, setTitle] = useState(task.title);
  const [saveTimer, setSaveTimer] = useState<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setTitle(task.title);
  }, [task.id, task.title]);

  const onTitleChange = (value: string) => {
    setTitle(value);
    if (saveTimer) clearTimeout(saveTimer);
    setSaveTimer(
      setTimeout(() => {
        if (value.trim() && value !== task.title) void app.updateTask(task.id, { title: value.trim() });
      }, 500),
    );
  };

  return (
    <TaskDetailShell leading={<PriorityFlag priority={task.priority} />} onClose={props.onClose}>
      <Stack direction="row" align="start" gap="sm">
        <TaskCheck size="lg" label={task.status === "done" ? "Mark incomplete" : "Complete"} checked={task.status === "done"} onClick={() => void app.toggleTask(task)} />
        <Textarea appearance="bare" font="title" height="auto" resize="none" rows={2} value={title} onChange={(e) => onTitleChange(e.target.value)} />
      </Stack>

      <MetaRows task={task} />

      {/* Description — TipTap */}
      <Stack padding="none">
        <RichTextEditor
          bare
          value={task.descriptionHtml ?? ""}
          placeholder="Add notes…"
          onBlur={(html) => {
            if (html !== (task.descriptionHtml ?? "")) void app.updateTask(task.id, { descriptionHtml: html });
          }}
        />
      </Stack>

      <ChecklistEditor
        items={task.checklist.map((c) => ({ id: c.id, content: c.content, checked: c.checked }))}
        onToggle={(id, checked) => void app.toggleChecklistItem(task.id, id, checked)}
        onDelete={(id) => void app.deleteChecklistItem(task.id, id)}
        onAdd={(content) => void app.addChecklistItem(task.id, content)}
      />
    </TaskDetailShell>
  );
}

function toLocalInput(iso: string): string {
  return new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function MetaRows(props: { task: Task }) {
  const app = useTwoDoo();
  const { task } = props;

  const dateValue = task.startAt ? toLocalInput(task.startAt) : "";
  const endDateValue = task.endAt && task.endAt !== task.startAt ? toLocalInput(task.endAt) : "";

  return (
    <Stack gap="sm">
      <TaskMetaRow icon={<Flag />}>
        <PriorityPicker value={task.priority} onChange={(p) => void app.updateTask(task.id, { priority: p })} />
      </TaskMetaRow>

      <TaskMetaRow icon={<Hash />}>
        <Stack direction="row" wrap align="center" gap="xs">
          {task.tags.map((tag) => (
            <Badge key={tag.id} tone="success">
              #{tag.name}
            </Badge>
          ))}
          {task.tags.length === 0 && <Text as="span" variant="tiny">No tags</Text>}
        </Stack>
      </TaskMetaRow>

      <TaskMetaRow icon={<Repeat />}>
        <Text as="span" variant={task.recurrenceRule ? "body" : "tiny"}>
          {describeRecurrence(task.recurrenceRule) ?? "Does not repeat"}
        </Text>
      </TaskMetaRow>

      <TaskMetaRow icon={<ChevronDown className="text-transparent" />}>
        <Stack direction="row" wrap align="center" gap="sm">
          <Input
            type="datetime-local"
            size="sm"
            span="md"
            value={dateValue}
            onChange={(e) => {
              const v = e.target.value;
              void app.updateTask(task.id, {
                startAt: v ? new Date(v).toISOString() : null,
                endAt: endDateValue || (v ? new Date(v).toISOString() : null),
                allDay: false,
              });
            }}
          />
          <Input
            type="datetime-local"
            size="sm"
            span="md"
            value={endDateValue}
            title="End"
            onChange={(e) => {
              const v = e.target.value;
              void app.updateTask(task.id, { endAt: v ? new Date(v).toISOString() : dateValue ? new Date(dateValue).toISOString() : null });
            }}
          />
        </Stack>
      </TaskMetaRow>

      <Stack direction="row">
        <Button variant="ghost" size="sm" title="Move to trash" onClick={() => void app.trashTask(task.id).then(() => app.setActiveTaskId(null))}>
          <Trash2 /> Delete task
        </Button>
      </Stack>
    </Stack>
  );
}

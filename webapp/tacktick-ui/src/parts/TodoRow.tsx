import { TaskRow, Text } from "@twodb/blocks";
import type { BoardSetup, TicketInfo } from "../api/tacktick.ts";
import { isClosed } from "../lib/words.ts";
import { useChange } from "./change.ts";
import { EditText } from "./edit.tsx";
import { TodoMeter } from "./TodoMeter.tsx";

/** Plain, editable todo row. Task identifiers, statuses, labels and avatars belong to task rows. */
export function TodoRow({ of: t, setup, items, onOpen, active, current, onSelect, selected }: { of: TicketInfo; setup: BoardSetup; onOpen: () => void; active?: boolean; current?: boolean; onSelect?: (on: boolean, range: boolean) => void; selected?: boolean; items?: import("../api/tacktick.ts").ChecklistItemRow[] }) {
  const { change } = useChange();
  const done = isClosed(t.kind);
  return <TaskRow
    variant="plain"
    title={t.ticket.title}
    titleContent={<EditText label={`Todo title: ${t.ticket.title}`} size="compact" appearance="bare" emphasis={done ? "done" : "normal"} disabled={setup.board.archived} required value={t.ticket.title} onFocus={onOpen} onSave={(title) => void change([t], {}, { title })} />}
    done={done}
    completion={<TodoMeter of={t} setup={setup} items={items} />}
    when={t.ticket.due_on ? <Text as="span" type="micro">{t.ticket.due_on}{t.ticket.due_time ? ` · ${t.ticket.due_time}` : ""}</Text> : null}
    active={active}
    current={current}
    onSelect={onSelect}
    selected={selected}
    onOpen={onOpen}
  />;
}


import { Plus } from "lucide-react";
import { useState } from "react";
import { CheckRow, CheckRows, ContextMeter, EmptyState, IconButton, Stack, Text, Textarea } from "../../src";
import type { Ticket } from "./types";

type Item = NonNullable<Ticket["items"]>[number];
interface Props {
  ticket: Ticket;
  onChange: (change: Partial<Pick<Ticket, "title" | "description" | "items" | "done">>) => void;
}

export const initialSubtasks: Record<string, Item[]> = {
  "t-groceries": [
    { id: "vegetables", title: "Vegetables", done: true },
    { id: "fruit", title: "Fruit", done: true },
    { id: "breakfast", title: "Breakfast supplies", done: false },
    { id: "milk", title: "Milk and yoghurt", done: false },
    { id: "bread", title: "Bread", done: false },
    { id: "pantry", title: "Pantry staples", done: false },
  ],
};

function SubtaskTitle({ item, fresh, onChange, onEnter, onCancel }: { item: Item; fresh: boolean; onChange: (title: string) => void; onEnter: () => void; onCancel: () => void }) {
  return <Textarea
    aria-label={fresh ? "New subtask title" : `Subtask title: ${item.title}`}
    value={item.title}
    data-subtask-id={item.id}
    autoFocus={fresh}
    placeholder={fresh ? "New subtask" : ""}
    onChange={(event) => onChange(event.target.value.replace(/\n/g, " "))}
    onKeyDown={(event) => {
      if (event.key === "Enter") { event.preventDefault(); onEnter(); }
      if (event.key === "Escape" && fresh) { event.preventDefault(); onCancel(); }
    }}
    onBlur={() => { if (fresh && !item.title.trim()) onCancel(); }}
    height="content"
    minLines={1}
    maxLines={2}
    appearance="bare"
    resize="none"
    className={`typ-body min-h-5 py-0 ${item.done ? "typ-hint line-through" : ""}`}
  />;
}

/** Todo details are deliberately separate from the full task editor. */
export function TodoDetails({ ticket, onChange }: Props) {
  const items = ticket.items ?? [];
  const [adding, setAdding] = useState<string | null>(null);
  const completed = items.filter((item) => item.done).length;
  const updateItems = (items: Item[]) => onChange({ items, done: items.length > 0 ? items.every((item) => item.done) : ticket.done });
  const add = () => {
    if (adding) return;
    const id = `new-${Date.now()}`;
    updateItems([...items, { id, title: "", done: false }]);
    setAdding(id);
  };
  const enter = (item: Item) => {
    const next = items[items.findIndex((entry) => entry.id === item.id) + 1];
    setAdding(null);
    if (next) requestAnimationFrame(() => { const field = document.querySelector<HTMLTextAreaElement>(`[data-subtask-id="${next.id}"]`); field?.focus(); field?.select(); });
    else if (item.title.trim()) {
      const id = `new-${Date.now()}`;
      updateItems([...items, { id, title: "", done: false }]);
      setAdding(id);
    }
  };
  return <Stack grow fill scroll="y">
    <Stack padding="lg" gap="lg" className="w-full">
      <Stack direction="row" align="center" gap="sm"><ContextMeter variant="done" used={items.length ? completed : ticket.done ? 1 : 0} limit={items.length || 1} label={`Done: ${ticket.title}`} unitLabel="complete" onDoneChange={() => { const done = items.length ? completed !== items.length : !ticket.done; onChange({ done, items: items.map((item) => ({ ...item, done })) }); }} />
      <Textarea
        aria-label="Todo title"
        font="heading-6"
        value={ticket.title}
        onChange={(event) => onChange({ title: event.target.value.replace(/\n/g, " ") })}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}

        height="content"
        minLines={1}
        maxLines={3}
        appearance="bare"
        resize="none"
        className="typ-heading-6 min-h-7 py-0"
      /></Stack>
      <Textarea aria-label="Todo content" placeholder="Add a note…" value={ticket.description} onChange={(event) => onChange({ description: event.target.value })} height="content" minLines={3} maxLines={14} appearance="bare" resize="none"  />
      <Stack gap="sm" divider="top" className="pt-4">
        <Stack direction="row" align="center" gap="sm">
          <Text as="h2" type="caption-strong" grow>Subtasks</Text>
          <IconButton label="Add subtask" size="sm" onClick={add}><Plus /></IconButton>
        </Stack>
        {items.length ? <CheckRows label="Subtasks">{items.map((item) => <CheckRow key={item.id} label={item.title || "New subtask"} done={item.done} disabled={item.id === adding} onDone={(next) => updateItems(items.map((entry) => entry.id === item.id ? { ...entry, done: next } : entry))}><SubtaskTitle
          item={item}
          onEnter={() => enter(item)}
          fresh={item.id === adding}
          onChange={(next) => updateItems(items.map((entry) => entry.id === item.id ? { ...entry, title: next } : entry))}
          onCancel={() => { updateItems(items.filter((entry) => entry.id !== item.id)); setAdding(null); }}
        /></CheckRow>)}</CheckRows> : <EmptyState size="sm" title="No subtasks" description="Add a small step with the plus button." />}
      </Stack>
    </Stack>
  </Stack>;
}

import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Button, Checkbox, IconButton, Input } from "@twodb/blocks";
import { Section } from "./Section";
import { ProgressBar } from "../../components/Visuals";
import { useProjectCtx } from "../../lib/project-context";
import type { Checklist, TicketDetail } from "../../lib/types";
import type { TicketPageApi } from "./useTicketPage";

function AddInput({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (v.trim()) {
          onAdd(v.trim());
          setV("");
        }
      }}
    >
      <Input appearance="bare" size="sm" value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} />
    </form>
  );
}

function ChecklistCard({ c, api }: { c: Checklist; api: TicketPageApi }) {
  const done = c.items.filter((i) => i.done).length;
  return (
    <div className="flex flex-col gap-1 rounded-md border border-outline p-3">
      <div className="flex items-center gap-2">
        <Input
          appearance="bare"
          emphasis="strong"
          size="sm"
          defaultValue={c.title}
          key={c.title}
          onBlur={(e) => e.target.value.trim() && e.target.value !== c.title && api.checklist.rename.mutate({ id: c.id, title: e.target.value.trim() })}
        />
        <span className="text-xs text-ink-muted">
          {done}/{c.items.length}
        </span>
        <IconButton label="Delete checklist" variant="danger" size="sm" onClick={() => api.checklist.remove.mutate(c.id)}>
          <Trash2 />
        </IconButton>
      </div>
      {c.items.length ? <ProgressBar done={done} total={c.items.length} /> : null}
      {c.items.map((i) => (
        <div key={i.id} className="group flex items-center gap-2 rounded-sm px-1 py-0.5 hover:bg-stone">
          <Checkbox checked={i.done} onCheckedChange={(v) => api.checklist.updateItem.mutate({ id: i.id, done: v === true })} />
          <Input
            appearance="bare"
            size="sm"
            emphasis={i.done ? "done" : "normal"}
            defaultValue={i.text}
            key={i.text}
            onBlur={(e) => e.target.value.trim() && e.target.value !== i.text && api.checklist.updateItem.mutate({ id: i.id, text: e.target.value.trim() })}
          />
          <IconButton label="Remove item" variant="danger" size="sm" onClick={() => api.checklist.removeItem.mutate(i.id)}>
            <X />
          </IconButton>
        </div>
      ))}
      <AddInput placeholder="Add an item…" onAdd={(text) => api.checklist.addItem.mutate({ checklistId: c.id, text })} />
    </div>
  );
}

export function ChecklistsPanel({ t, api }: { t: TicketDetail; api: TicketPageApi }) {
  const { project } = useProjectCtx();
  const [adding, setAdding] = useState(false);
  if (!project.checklistsEnabled) return null;
  return (
    <Section
      title="Checklists"
      count={t.checklists.length}
      action={
        <Button variant="muted" size="xs" onClick={() => setAdding(true)}>
          <Plus className="size-3" />
          Add
        </Button>
      }
    >
      {t.checklists.map((c) => (
        <ChecklistCard key={c.id} c={c} api={api} />
      ))}
      {adding ? (
        <AddInput
          placeholder="Checklist title, press Enter"
          onAdd={(title) => {
            api.checklist.add.mutate(title);
            setAdding(false);
          }}
        />
      ) : null}
    </Section>
  );
}

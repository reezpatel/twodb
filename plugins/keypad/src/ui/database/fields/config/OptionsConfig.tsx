import { Button, IconButton, Input, PopoverMenu, Select } from "@twodb/blocks";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { Field, OptionColor, SelectOption } from "../../../../shared/model.js";
import { OPTION_COLORS } from "../../../../shared/model.js";
import { OPTION_BG, OPTION_DOT, newId } from "../../../lib/format.js";

/** Edit option names/colors (and status groups); deletion clears the option from rows server-side. */
export function OptionsConfig({ field, onSave }: { field: Field; onSave: (options: SelectOption[]) => void }) {
  const options = field.config.options ?? [];
  const [draft, setDraft] = useState("");
  const update = (id: string, patch: Partial<SelectOption>) => onSave(options.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  const add = () => {
    const name = draft.trim();
    if (!name || options.some((o) => o.name.toLowerCase() === name.toLowerCase())) return;
    onSave([
      ...options,
      { id: newId(), name, color: OPTION_COLORS[(options.length + 1) % OPTION_COLORS.length], ...(field.type === "status" ? { group: "todo" as const } : {}) },
    ]);
    setDraft("");
  };
  return (
    <div className="px-1">
      <div className="px-1 pb-1 pt-2 text-[11.5px] font-semibold text-ink-muted">Options</div>
      {options.map((o) => (
        <div key={o.id} className="group flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-ink/[0.04]">
          <PopoverMenu
            trigger={
              <IconButton size="sm" label="Color" className="size-4 border border-outline" style={{ background: OPTION_BG[o.color] }} />
            }
          >
            <div className="grid grid-cols-3 gap-1 p-2">
              {OPTION_COLORS.map((c: OptionColor) => (
                <Button key={c} type="button" variant="ghost" size="xs" align="start" className="capitalize" onClick={() => update(o.id, { color: c })}>
                  <span className="size-3 rounded-full" style={{ background: OPTION_DOT[c] }} /> {c}
                </Button>
              ))}
            </div>
          </PopoverMenu>
          <Input
            size="xs"
            appearance="bare"
            defaultValue={o.name}
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== o.name && update(o.id, { name: e.target.value.trim() })}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
          {field.type === "status" ? (
            <Select size="sm" span="auto" value={o.group ?? "todo"} onChange={(e) => update(o.id, { group: e.target.value as SelectOption["group"] })}>
              <option value="todo">To-do</option>
              <option value="in_progress">In progress</option>
              <option value="complete">Complete</option>
            </Select>
          ) : null}
          <IconButton variant="danger" size="sm" label="Delete option" className="opacity-0 group-hover:opacity-100" onClick={() => onSave(options.filter((x) => x.id !== o.id))}>
            <Trash2 size={13} />
          </IconButton>
        </div>
      ))}
      <div className="flex items-center gap-1.5 px-1 py-0.5">
        <Plus size={14} className="text-ink-muted" />
        <Input size="xs" appearance="bare" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Add an option" />
      </div>
    </div>
  );
}

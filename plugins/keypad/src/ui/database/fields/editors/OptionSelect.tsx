import { Input, MenuItem } from "@twodb/blocks";
import { useState } from "react";
import { Check, Plus } from "lucide-react";
import type { Field, SelectOption } from "../../../../shared/model.js";
import { OPTION_COLORS } from "../../../../shared/model.js";
import { OptionPill } from "../OptionPill.js";
import { useGarden } from "../../../lib/queries.js";
import { newId } from "../../../lib/format.js";

/** Notion-style option picker: type to filter, Enter to create, click to toggle. */
export function OptionSelect({ field, value, onChange, multi }: { field: Field; value: unknown; onChange: (v: unknown) => void; multi: boolean }) {
  const garden = useGarden();
  const [q, setQ] = useState("");
  const options = field.config.options ?? [];
  const selected: string[] = multi ? ((value as string[] | null) ?? []) : value ? [value as string] : [];
  const filtered = options.filter((o) => o.name.toLowerCase().includes(q.trim().toLowerCase()));
  const exact = options.some((o) => o.name.toLowerCase() === q.trim().toLowerCase());

  const toggle = (id: string) => {
    if (multi) onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
    else onChange(selected[0] === id ? null : id);
    setQ("");
  };

  const create = async () => {
    const name = q.trim();
    if (!name) return;
    const option: SelectOption = {
      id: newId(),
      name,
      color: OPTION_COLORS[(options.length + 1) % OPTION_COLORS.length],
      ...(field.type === "status" ? { group: "todo" as const } : {}),
    };
    await garden.patchField(field.id, { config: { ...field.config, options: [...options, option] } });
    toggle(option.id);
  };

  const groups = field.type === "status" ? (["todo", "in_progress", "complete"] as const) : [null];
  const groupLabel = { todo: "To-do", in_progress: "In progress", complete: "Complete" };

  return (
    <div className="w-[260px]">
      <div className="flex min-h-9 flex-wrap items-center gap-1 border-b border-outline px-2 py-1.5">
        {selected.map((id) => {
          const o = options.find((x) => x.id === id);
          return o ? <OptionPill key={id} option={o} onRemove={() => toggle(id)} /> : null;
        })}
        <Input
          size="xs"
          appearance="bare"
          span="auto"
          className="min-w-[60px] flex-1"
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const first = filtered[0];
              if (q.trim() && !exact) void create();
              else if (first) toggle(first.id);
            }
            if (e.key === "Backspace" && !q && selected.length) toggle(selected[selected.length - 1]);
          }}
          placeholder={selected.length ? "" : "Search or create…"}
        />
      </div>
      <div className="max-h-[260px] overflow-y-auto p-1">
        {groups.map((g) => {
          const list = g ? filtered.filter((o) => (o.group ?? "todo") === g) : filtered;
          if (g && !list.length) return null;
          return (
            <div key={g ?? "all"}>
              {g ? <div className="px-2 pb-0.5 pt-1.5 text-[11px] font-semibold text-ink-muted">{groupLabel[g]}</div> : null}
              {list.map((o) => (
                <MenuItem key={o.id} trailing={selected.includes(o.id) ? <Check size={14} /> : undefined} onClick={() => toggle(o.id)}>
                  <OptionPill option={o} />
                </MenuItem>
              ))}
            </div>
          );
        })}
        {q.trim() && !exact ? (
          <MenuItem icon={<Plus size={14} />} onClick={() => void create()}>
            Create <OptionPill option={{ name: q.trim(), color: OPTION_COLORS[(options.length + 1) % OPTION_COLORS.length] }} />
          </MenuItem>
        ) : null}
        {!filtered.length && !q.trim() ? <div className="px-2 py-1.5 text-[13px] text-ink-muted">Type to create an option</div> : null}
      </div>
    </div>
  );
}

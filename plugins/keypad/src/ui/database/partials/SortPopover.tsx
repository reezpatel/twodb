import { Button, IconButton, Select } from "@twodb/blocks";
import { Plus, Trash2 } from "lucide-react";
import type { Field, SortSpec } from "../../../shared/model.js";

export function SortPopover({ fields, sorts, onSave }: { fields: Field[]; sorts: SortSpec[]; onSave: (s: SortSpec[]) => void }) {
  const set = (i: number, s: SortSpec | null) => onSave(s ? sorts.map((x, j) => (j === i ? s : x)) : sorts.filter((_, j) => j !== i));
  const unused = fields.filter((f) => !sorts.some((s) => s.fieldId === f.id));
  return (
    <div className="w-[340px] p-2">
      {sorts.length === 0 ? <div className="px-1 py-1.5 text-[13px] text-ink-muted">No sorts applied</div> : null}
      {sorts.map((s, i) => (
        <div key={`${s.fieldId}-${i}`} className="flex items-center gap-1.5 py-1">
          <Select size="sm" value={s.fieldId} onChange={(e) => set(i, { ...s, fieldId: e.target.value })}>
            {fields.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
          <Select size="sm" span="sm" value={s.direction} onChange={(e) => set(i, { ...s, direction: e.target.value as "asc" | "desc" })}>
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </Select>
          <IconButton variant="danger" size="sm" label="Remove sort" onClick={() => set(i, null)}>
            <Trash2 size={14} />
          </IconButton>
        </div>
      ))}
      {unused.length ? (
        <Button type="button" variant="quiet" size="xs" className="gap-1 rounded-md px-2 py-1 text-[13px]" onClick={() => onSave([...sorts, { fieldId: unused[0].id, direction: "asc" }])}>
          <Plus size={14} /> Add sort
        </Button>
      ) : null}
    </div>
  );
}

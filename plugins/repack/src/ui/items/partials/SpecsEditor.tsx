import { Button, IconButton, Input } from "@twodb/blocks";
import { Plus, X } from "lucide-react";
import type { SpecRow } from "../hooks/useItemEditor";

export function SpecsEditor({
  rows,
  onChange,
  onAdd,
  onRemove,
}: {
  rows: SpecRow[];
  onChange: (i: number, r: SpecRow) => void;
  onAdd: () => void;
  onRemove: (i: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="overflow-hidden rounded-md border border-outline bg-paper">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center border-b border-outline last:border-b-0">
            <Input
              size="compact"
              appearance="bare"
              value={r.key}
              onChange={(e) => onChange(i, { ...r, key: e.target.value })}
              placeholder="Property"
              className="h-10 w-[38%] rounded-none border-r border-outline bg-stone/40 px-3 font-semibold"
            />
            <Input
              size="compact"
              appearance="bare"
              value={r.value}
              onChange={(e) => onChange(i, { ...r, value: e.target.value })}
              placeholder="—"
              className="h-10 px-3"
            />
            <IconButton label="Remove row" size="sm" onClick={() => onRemove(i)} className="mr-1">
              <X className="size-3.5" />
            </IconButton>
          </div>
        ))}
      </div>
      <Button variant="quiet" size="sm" onClick={onAdd}>
        <Plus className="size-3.5" /> Add property
      </Button>
    </div>
  );
}

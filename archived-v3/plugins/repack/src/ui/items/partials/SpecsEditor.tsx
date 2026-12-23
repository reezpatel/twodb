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
      {rows.map((r, i) => (
        <div key={i} className="flex gap-2">
          <Input
            size="compact"
            value={r.key}
            onChange={(e) => onChange(i, { ...r, key: e.target.value })}
            placeholder="Property"
            className="w-2/5 font-medium"
          />
          <Input size="compact" value={r.value} onChange={(e) => onChange(i, { ...r, value: e.target.value })} placeholder="—" className="flex-1" />
          <IconButton label="Remove row" size="lg" onClick={() => onRemove(i)}>
            <X className="size-3.5" />
          </IconButton>
        </div>
      ))}
      <Button variant="quiet" size="compact" onClick={onAdd}>
        <Plus className="size-3.5" /> Add property
      </Button>
    </div>
  );
}

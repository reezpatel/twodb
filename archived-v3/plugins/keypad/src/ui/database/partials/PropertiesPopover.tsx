import { IconButton, MenuItem, PopoverMenu } from "@twodb/blocks";
import { useState } from "react";
import { Eye, EyeOff, GripVertical, Plus } from "lucide-react";
import type { DatabaseViewModel } from "../hooks/useDatabaseView.js";
import { withFieldOrder } from "../lib/view-utils.js";
import { FieldIcon } from "../fields/fieldMeta.js";
import { AddFieldMenu } from "../fields/AddFieldMenu.js";

/** Show/hide + drag-reorder fields for the current view. */
export function PropertiesPopover({ m }: { m: DatabaseViewModel }) {
  const [drag, setDrag] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  if (!m.view) return null;
  const view = m.view;
  const ids = m.vfields.map((v) => v.field.id);
  const drop = (target: string) => {
    if (!drag || drag === target) return;
    const next = ids.filter((id) => id !== drag);
    next.splice(next.indexOf(target), 0, drag);
    void m.garden.patchView(view.databaseId, view.id, { config: withFieldOrder(view, m.fields, next) });
  };
  return (
    <div className="w-[260px] p-1">
      <div className="max-h-[360px] overflow-y-auto">
        {m.vfields.map(({ field, hidden }) => (
          <div
            key={field.id}
            draggable={field.id !== "title"}
            onDragStart={() => setDrag(field.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => (drop(field.id), setDrag(null))}
            className="group flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] hover:bg-ink/[0.04]"
          >
            <GripVertical size={13} className={field.id === "title" ? "opacity-0" : "cursor-grab text-ink-muted/60"} />
            <FieldIcon type={field.type} />
            <span className={`min-w-0 flex-1 truncate ${hidden ? "text-ink-muted" : ""}`}>{field.name}</span>
            {field.id !== "title" ? (
              <IconButton size="sm" label={hidden ? "Show" : "Hide"} onClick={() => void m.setFieldSetting(field.id, { hidden: !hidden })}>
                {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
              </IconButton>
            ) : null}
          </div>
        ))}
      </div>
      <div className="mt-1 border-t border-outline pt-1">
        <PopoverMenu
          open={adding}
          onOpenChange={setAdding}
          side="right"
          trigger={
            <MenuItem tone="muted" icon={<Plus size={14} />}>
              New property
            </MenuItem>
          }
        >
          <AddFieldMenu databaseId={view.databaseId} onCreated={(f) => (setAdding(false), void m.setFieldSetting(f.id, { hidden: false }))} />
        </PopoverMenu>
      </div>
    </div>
  );
}

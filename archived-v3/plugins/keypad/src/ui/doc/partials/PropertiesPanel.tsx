import { useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import type { Field, RecordDetail } from "../../../shared/model.js";
import { Button, PopoverMenu, cn } from "@twodb/blocks";
import { useGarden } from "../../lib/queries.js";
import { useNavigate } from "../../lib/keypad-context.js";
import { usePeek } from "../../lib/usePeek.js";
import { RecordIcon } from "../../ui/RecordIcon.js";
import { FieldIcon } from "../../database/fields/fieldMeta.js";
import { FieldMenu } from "../../database/fields/FieldMenu.js";
import { AddFieldMenu } from "../../database/fields/AddFieldMenu.js";
import { PropertyValue } from "../../database/fields/PropertyValue.js";

const HIDDEN = new Set(["title", "created_by"]);

/** Collapsible property sheet: the page's database fields + values (every page lives in a database). */
export function PropertiesPanel({ record, defaultOpen = true }: { record: RecordDetail; defaultOpen?: boolean }) {
  const garden = useGarden();
  const navigate = useNavigate();
  const { openPeek } = usePeek();
  const [open, setOpen] = useState(defaultOpen);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const fields = (record.fields ?? []).filter((f) => !HIDDEN.has(f.id));
  const parentDb = record.ancestors.at(-1)?.kind === "database" ? record.ancestors.at(-1) : null;
  const valueOf = (f: Field) => (f.id === "created_time" ? record.createdAt : f.id === "updated_time" ? record.updatedAt : record.values?.[f.id]);

  return (
    <div className="mt-4">
      <Button
        type="button"
        variant="quiet"
        size="xs"
        onClick={() => setOpen((o) => !o)}
        className="h-7 gap-1 rounded-md px-0 pr-2 text-[13px] font-medium hover:bg-transparent"
      >
        <ChevronRight size={14} className={cn("transition-transform", open && "rotate-90")} />
        Properties
        {!open ? <span className="text-[12px] font-normal">· {fields.length}</span> : null}
      </Button>
      {open ? (
        <div className="mt-1 space-y-px">
          {parentDb ? (
            <div className="flex min-h-[30px] items-center">
              <div className="w-[160px] shrink-0 px-2 text-[13px] text-ink-muted">Database</div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => navigate(`/${parentDb.id}`)}
                className="gap-1.5 rounded-md px-2 py-1 text-[13.5px] font-normal hover:bg-ink/[0.05]"
              >
                <RecordIcon icon={parentDb.icon} kind="database" size={14} /> {parentDb.title || "Untitled"}
              </Button>
            </div>
          ) : null}
          {fields.map((f) => (
            <div key={f.id} className="flex items-start">
              <PopoverMenu
                open={menu === f.id}
                onOpenChange={(o) => setMenu(o ? f.id : null)}
                trigger={
                  <Button
                    type="button"
                    variant="quiet"
                    size="xs"
                    align="start"
                    className="h-[30px] w-[160px] shrink-0 gap-1.5 rounded-md px-2 py-0 text-[13px] font-normal hover:bg-ink/[0.05]"
                  >
                    <FieldIcon type={f.type} size={14} />
                    <span className="truncate">{f.name}</span>
                  </Button>
                }
              >
                <FieldMenu field={f} fields={record.fields ?? []} actions={{ onClose: () => setMenu(null) }} />
              </PopoverMenu>
              <div className="min-w-0 flex-1">
                <PropertyValue
                  field={f}
                  value={valueOf(f)}
                  relations={record.relations}
                  variant="panel"
                  onOpenRecord={openPeek}
                  onChange={(v) => void garden.setValues(record.id, { [f.id]: v })}
                />
              </div>
            </div>
          ))}
          {record.databaseId && !record.deletedAt ? (
            <PopoverMenu
              open={adding}
              onOpenChange={setAdding}
              trigger={
                <Button
                  type="button"
                  variant="quiet"
                  size="xs"
                  className="h-[30px] gap-1.5 rounded-md px-2 py-0 text-[13px] font-normal hover:bg-ink/[0.05]"
                >
                  <Plus size={14} /> Add property
                </Button>
              }
            >
              <AddFieldMenu databaseId={record.databaseId} onCreated={(f) => (setAdding(false), setMenu(f.id))} />
            </PopoverMenu>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

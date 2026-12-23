import { Button, PopoverMenu } from "@twodb/blocks";
import { useRef, useState } from "react";
import type { Field } from "../../../shared/model.js";
import { FieldIcon } from "../fields/fieldMeta.js";
import { FieldMenu, type FieldMenuActions } from "../fields/FieldMenu.js";

/** Column header: click → field menu, drag the right edge → resize (persisted on release). */
export function TableHeaderCell({
  field,
  fields,
  width,
  onResize,
  actions,
}: {
  field: Field;
  fields: Field[];
  width: number;
  onResize: (w: number) => void;
  actions: FieldMenuActions;
}) {
  const [open, setOpen] = useState(false);
  const [live, setLive] = useState<number | null>(null);
  const start = useRef<{ x: number; w: number } | null>(null);
  const w = live ?? width;

  const onDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    start.current = { x: e.clientX, w: width };
    const move = (ev: MouseEvent) => start.current && setLive(Math.max(80, Math.min(800, start.current.w + ev.clientX - start.current.x)));
    const up = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (start.current) onResize(Math.max(80, Math.min(800, start.current.w + ev.clientX - start.current.x)));
      start.current = null;
      setTimeout(() => setLive(null), 300);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  return (
    <div className="relative shrink-0 border-r border-outline/70 last:border-r-0" style={{ width: w }}>
      <PopoverMenu
        open={open}
        onOpenChange={setOpen}
        trigger={
          <Button type="button" variant="quiet" size="sm" width="full" align="start" className="h-[34px] gap-1.5 rounded-none px-2 text-[13px] font-normal">
            <FieldIcon type={field.type} size={13} />
            <span className="truncate">{field.name}</span>
            {field.error ? (
              <span className="text-destructive" title={field.error}>
                !
              </span>
            ) : null}
          </Button>
        }
      >
        <FieldMenu field={field} fields={fields} actions={{ ...actions, onClose: () => setOpen(false) }} />
      </PopoverMenu>
      <div onMouseDown={onDown} className="absolute -right-[3px] top-0 z-10 h-full w-[6px] cursor-col-resize hover:bg-ion-deep/40" />
    </div>
  );
}

import { useState } from "react";
import { Plus } from "lucide-react";
import { VIEW_TYPES } from "../../../shared/model.js";
import { Button, IconButton, MenuItem, MenuLabel, PopoverMenu, cn } from "@twodb/blocks";
import type { DatabaseViewModel } from "../hooks/useDatabaseView.js";
import { VIEW_META } from "./viewIcons.js";

export function ViewTabs({ m }: { m: DatabaseViewModel }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
      {m.views.map((v) => {
        const { Icon } = VIEW_META[v.type];
        const active = v.id === m.view?.id;
        return (
          <Button key={v.id} type="button" variant={active ? "tabActive" : "tab"} size="xs" className="h-8 shrink-0 gap-1.5 rounded-md px-2 text-[13.5px]" onClick={() => m.selectView(v.id)}>
            <Icon size={15} strokeWidth={1.7} />
            <span className={cn("max-w-[160px] truncate", active && "font-medium")}>{v.name}</span>
          </Button>
        );
      })}
      <PopoverMenu
        open={adding}
        onOpenChange={setAdding}
        trigger={
          <IconButton label="Add view">
            <Plus size={15} />
          </IconButton>
        }
      >
        <div className="w-[200px] p-1">
          <MenuLabel>Add a view</MenuLabel>
          {VIEW_TYPES.map((t) => {
            const { Icon, label } = VIEW_META[t];
            return (
              <MenuItem
                key={t}
                icon={<Icon size={15} />}
                onClick={() => {
                  setAdding(false);
                  void m.createView(t, label);
                }}
              >
                {label}
              </MenuItem>
            );
          })}
        </div>
      </PopoverMenu>
    </div>
  );
}

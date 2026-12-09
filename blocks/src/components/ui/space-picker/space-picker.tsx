import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { ChevronsUpDown, Layers, Minus } from "lucide-react";
import { cn } from "../../../lib/utils";
import { Badge } from "../badge/badge";
import { Button } from "../button/button";
import { Checkbox } from "../form/checkbox";

export interface SpaceOption {
  id: string;
  name: string;
}

export interface SpacePickerProps {
  spaces: SpaceOption[];
  /** Selected space ids; an empty selection means all spaces. */
  selected: string[];
  onChange: (ids: string[]) => void;
  label?: string;
  className?: string;
}

/** Multi-select Space scope picker with an explicit all-spaces option. */
function SpacePicker({ spaces, selected, onChange, label = "Select spaces", className }: SpacePickerProps) {
  const id = React.useId();
  const allSelected = selected.length === 0;
  const value = allSelected
    ? "All spaces"
    : selected.length === 1
      ? (spaces.find((space) => space.id === selected[0])?.name ?? selected[0])
      : `${selected.length} spaces`;

  const toggle = (id: string) => {
    onChange(selected.includes(id) ? selected.filter((spaceId) => spaceId !== id) : [...selected, id]);
  };

  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label={label}
          className={cn("w-full justify-start gap-2 px-2 text-[13px] has-[>svg:first-child]:ps-2", className)}
        >
          <Layers className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-start font-medium">{value}</span>
          <Badge>{allSelected ? spaces.length : selected.length}</Badge>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" aria-hidden />
        </Button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          data-slot="space-picker-popover"
          side="right"
          align="start"
          sideOffset={8}
          className="z-50 w-64 rounded-[10px] border border-outline bg-popover p-1.5 text-ink shadow-lg outline-none"
        >
          <p className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Scope to spaces</p>

          <div className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-sm hover:bg-surface-muted">
            <Checkbox id={`${id}-all`} checked={allSelected} onCheckedChange={() => onChange([])} aria-label="All spaces" />
            <label htmlFor={`${id}-all`} className="min-w-0 flex-1 cursor-pointer font-medium">
              All spaces
            </label>
            <span className="text-[11px] text-muted-foreground">{spaces.length}</span>
          </div>

          <div className="my-1 border-t border-outline/60" />

          <div className="max-h-56 overflow-y-auto" role="group" aria-label="Spaces">
            {spaces.map((space) => {
              const checked = selected.includes(space.id);
              const checkboxId = `${id}-${space.id}`;
              return (
                <div key={space.id} className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-sm hover:bg-surface-muted">
                  <Checkbox id={checkboxId} checked={checked} onCheckedChange={() => toggle(space.id)} aria-label={space.name} />
                  <label htmlFor={checkboxId} className="min-w-0 flex-1 cursor-pointer truncate">
                    {space.name}
                  </label>
                </div>
              );
            })}
            {spaces.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">No spaces in this workspace.</p>}
          </div>

          {!allSelected && (
            <>
              <div className="my-1 border-t border-outline/60" />
              <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])} className="w-full justify-start px-2 has-[>svg:first-child]:ps-2">
                <Minus className="size-3.5" aria-hidden />
                Clear selection
              </Button>
            </>
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export { SpacePicker };

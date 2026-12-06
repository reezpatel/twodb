import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { Check, ChevronsUpDown, Layers, Minus } from "lucide-react";
import { cn } from "@twodb/blocks";

export interface SpaceOption {
  id: string;
  name: string;
}

export interface SpaceFooterProps {
  spaces: SpaceOption[];
  /** Selected space ids; empty = all spaces. */
  selected: string[];
  onChange: (ids: string[]) => void;
}

/**
 * Thin fixed footer: shows the active Space scope and opens a floating multi-select popover.
 * Empty selection means "All spaces" (the actor may see every space in the workspace).
 */
export function SpaceFooter({ spaces, selected, onChange }: SpaceFooterProps) {
  const [open, setOpen] = React.useState(false);
  const allSelected = selected.length === 0;
  const label = allSelected ? "All spaces" : selected.length === 1 ? (spaces.find((s) => s.id === selected[0])?.name ?? selected[0]) : `${selected.length} spaces`;

  const toggle = (id: string) => {
    onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);
  };

  return (
    <div data-slot="space-footer" className="fixed inset-x-0 bottom-0 z-40 border-t border-outline bg-paper/95 backdrop-blur">
      <div className="flex h-9 items-center justify-end gap-2 px-3 sm:px-4">
        <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
          <PopoverPrimitive.Trigger asChild>
            <button
              type="button"
              className={cn(
                "flex items-center gap-2 rounded-[7px] border border-outline bg-card px-2.5 py-1 text-xs text-ink shadow-sm transition-colors hover:bg-surface-muted",
                "focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-1",
              )}
              aria-label="Select spaces"
            >
              <Layers className="size-3.5 text-muted-foreground" />
              <span className="max-w-40 truncate font-medium">{label}</span>
              <span className="rounded-full bg-ink px-1.5 text-[10px] font-semibold text-paper">{allSelected ? spaces.length : selected.length}</span>
              <ChevronsUpDown className="size-3.5 text-muted-foreground" />
            </button>
          </PopoverPrimitive.Trigger>
          <PopoverPrimitive.Portal>
            <PopoverPrimitive.Content
              data-slot="space-footer-popover"
              side="top"
              align="end"
              sideOffset={8}
              className="z-50 w-64 rounded-[10px] border border-outline bg-popover p-1.5 text-ink shadow-lg outline-none"
            >
              <p className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Scope to spaces</p>

              <button
                type="button"
                onClick={() => onChange([])}
                className={cn(
                  "flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-sm transition-colors hover:bg-surface-muted",
                  allSelected && "bg-surface-muted",
                )}
              >
                <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-[4px] border border-outline", allSelected ? "border-ink bg-ink text-paper" : "bg-paper")}>
                  {allSelected && <Check className="size-3.5" strokeWidth={3} />}
                </span>
                <span className="flex-1 font-medium">All spaces</span>
                <span className="text-[11px] text-muted-foreground">{spaces.length}</span>
              </button>

              <div className="my-1 border-t border-outline/60" />

              <div className="max-h-56 overflow-y-auto" role="group" aria-label="Spaces">
                {spaces.map((space) => {
                  const checked = selected.includes(space.id);
                  return (
                    <button
                      key={space.id}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => toggle(space.id)}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-sm transition-colors hover:bg-surface-muted"
                    >
                      <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-[4px] border border-outline", checked ? "border-ink bg-ink text-paper" : "bg-paper")}>
                        {checked && <Check className="size-3.5" strokeWidth={3} />}
                      </span>
                      <span className="flex-1 truncate">{space.name}</span>
                    </button>
                  );
                })}
                {spaces.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground">No spaces in this workspace.</p>}
              </div>

              {!allSelected && (
                <>
                  <div className="my-1 border-t border-outline/60" />
                  <button
                    type="button"
                    onClick={() => onChange([])}
                    className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-surface-muted hover:text-ink"
                  >
                    <Minus className="size-3.5" />
                    Clear selection
                  </button>
                </>
              )}
            </PopoverPrimitive.Content>
          </PopoverPrimitive.Portal>
        </PopoverPrimitive.Root>
      </div>
    </div>
  );
}


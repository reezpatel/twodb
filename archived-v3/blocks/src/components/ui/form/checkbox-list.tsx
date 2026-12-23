import * as React from "react";
import { cn } from "../../../lib/utils";
import { Checkbox } from "./checkbox";

export interface CheckboxListOption {
  id: string;
  label: React.ReactNode;
}

export interface CheckboxListProps {
  options: CheckboxListOption[];
  value: string[];
  onChange: (value: string[]) => void;
  emptyText?: React.ReactNode;
  className?: string;
}

/** Bordered, scrollable multi-select of checkbox rows. */
function CheckboxList({ options, value, onChange, emptyText = "Nothing to select", className }: CheckboxListProps) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div data-slot="checkbox-list" className={cn("flex max-h-36 flex-col gap-1 overflow-y-auto rounded-[6px] border border-outline bg-paper p-2", className)}>
      {options.length === 0 ? <span className="text-[13px] text-ink-muted">{emptyText}</span> : null}
      {options.map((o) => (
        <label key={o.id} className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
          <Checkbox className="size-4" checked={value.includes(o.id)} onCheckedChange={() => toggle(o.id)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export { CheckboxList };

import { cva } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const chipVariants = cva("rounded-full border border-outline px-2.5 py-1 font-sans text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { active: { true: "bg-ink text-paper", false: "bg-paper text-ink-muted hover:bg-stone hover:text-ink" } },
  defaultVariants: { active: false },
});

export interface FilterChipOption {
  value: string;
  label: string;
  count?: number;
}

export interface FilterChipBarProps {
  options: FilterChipOption[];
  /** `undefined` = "All". */
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  allLabel?: string;
  className?: string;
}

/** Single-select filter bar with counts and an "All" chip. */
function FilterChipBar({ options, value, onChange, allLabel = "All", className }: FilterChipBarProps) {
  return (
    <div data-slot="filter-chip-bar" className={cn("flex shrink-0 flex-wrap items-center gap-1.5 border-b border-outline px-4 py-2", className)}>
      <button type="button" aria-pressed={!value} className={chipVariants({ active: !value })} onClick={() => onChange(undefined)}>
        {allLabel}
      </button>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} className={chipVariants({ active: value === o.value })} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined ? <span className={cn("ml-1", value === o.value ? "text-paper/70" : "text-ink-muted/60")}>{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export { FilterChipBar };

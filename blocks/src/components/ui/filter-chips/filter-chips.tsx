import { cn } from "../../../lib/utils";
import { ToggleChip, toggleChipVariants } from "../toggle-chip/toggle-chip";

/** Inverted active state distinguishes this single-select bar from multi-select chips. */
const filterChipBaseClass = cn(toggleChipVariants(), "px-2.5 py-1 text-xs font-medium", toggleChipVariants({ active: true }), toggleChipVariants({ active: false }));
const filterChipActiveClass = "border-ink bg-ink text-paper hover:border-ink hover:bg-ink hover:text-paper";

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
      <ToggleChip active={!value} className={cn(filterChipBaseClass, !value && filterChipActiveClass)} onClick={() => onChange(undefined)}>
        {allLabel}
      </ToggleChip>
      {options.map((o) => {
        const active = value === o.value;
        return (
          <ToggleChip key={o.value} active={active} className={cn(filterChipBaseClass, active && filterChipActiveClass)} onClick={() => onChange(o.value)}>
            {o.label}
            {o.count !== undefined ? <span className={cn("ml-1", active ? "text-paper/70" : "text-ink-muted/60")}>{o.count}</span> : null}
          </ToggleChip>
        );
      })}
    </div>
  );
}

export { FilterChipBar };

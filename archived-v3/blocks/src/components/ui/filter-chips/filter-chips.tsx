import type { ReactNode } from "react";
import { Badge } from "../../design-elements/atoms/badge/badge";
import { Chip } from "../../design-elements/atoms/chip/chip";
import { cn } from "../../../lib/utils";

export interface FilterChipOption {
  value: string;
  label: string;
  icon?: ReactNode;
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

/** Single-select filter bar built from the Chip atom, with an "All" chip and count badges. */
function FilterChipBar({ options, value, onChange, allLabel = "All", className }: FilterChipBarProps) {
  return (
    <div
      data-slot="filter-chip-bar"
      className={cn(
        "flex shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-outline px-4 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      <Chip size="sm" selected={!value} onClick={() => onChange(undefined)}>
        {allLabel}
      </Chip>
      {options.map((option) => {
        const active = value === option.value;
        return (
          <Chip size="sm" key={option.value} icon={option.icon} selected={active} onClick={() => onChange(active ? undefined : option.value)}>
            {option.label}
            {option.count !== undefined ? (
              <Badge tone={active ? "solid" : "neutral"} size="sm">
                {option.count}
              </Badge>
            ) : null}
          </Chip>
        );
      })}
    </div>
  );
}

export { FilterChipBar };

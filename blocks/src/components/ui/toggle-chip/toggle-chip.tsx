import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const toggleChipVariants = cva(
  "rounded-full border px-2.5 py-1 font-sans text-[12px] transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep disabled:cursor-not-allowed disabled:opacity-60",
  {
    variants: {
      active: {
        true: "border-ion-deep bg-ion-deep/10 text-ink",
        false: "border-outline text-ink-muted hover:border-ink-muted hover:text-ink",
      },
      shape: { pill: "rounded-full", box: "rounded-md px-3 py-1.5 font-mono", card: "flex flex-col items-start rounded-lg px-3 py-2 text-left" },
    },
    defaultVariants: { active: false, shape: "pill" },
  },
);

export interface ToggleChipProps extends Omit<React.ComponentProps<"button">, "type">, VariantProps<typeof toggleChipVariants> {}

/** Pressable chip for single/multi-select sets (scopes, transports…). */
function ToggleChip({ active, shape, className, ...props }: ToggleChipProps) {
  return <button type="button" aria-pressed={!!active} data-slot="toggle-chip" className={cn(toggleChipVariants({ active, shape }), className)} {...props} />;
}

export interface ToggleChipGroupOption {
  id: string;
  label: React.ReactNode;
  title?: string;
}

export interface ToggleChipGroupProps {
  /** Optional leading "All …" chip: active when `value` is empty. */
  allLabel?: string;
  /** Text between "All" and the specific chips. */
  separator?: string;
  options: ToggleChipGroupOption[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  className?: string;
}

/** Multi-select chip set with an "All" escape hatch (empty selection = all). */
function ToggleChipGroup({ allLabel, separator = "or", options, value, onChange, disabled, className }: ToggleChipGroupProps) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div data-slot="toggle-chip-group" className={cn("flex flex-wrap items-center gap-1.5", disabled && "opacity-60", className)}>
      {allLabel ? (
        <ToggleChip active={value.length === 0} disabled={disabled} onClick={() => onChange([])}>
          {allLabel}
        </ToggleChip>
      ) : null}
      {allLabel && options.length > 0 ? <span className="mx-1 text-[11px] text-ink-muted">{separator}</span> : null}
      {options.map((o) => (
        <ToggleChip key={o.id} title={o.title} active={value.includes(o.id)} disabled={disabled} onClick={() => toggle(o.id)}>
          {o.label}
        </ToggleChip>
      ))}
    </div>
  );
}

export { ToggleChip, ToggleChipGroup, toggleChipVariants };

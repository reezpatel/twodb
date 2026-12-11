import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const segmentedVariants = cva("inline-flex rounded-lg border border-outline bg-stone p-0.5", {
  variants: { size: { sm: "text-xs", md: "text-sm" } },
  defaultVariants: { size: "sm" },
});
const segmentVariants = cva("inline-flex items-center justify-center gap-1.5 rounded-md font-sans outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: {
    size: { sm: "px-2.5 py-1", md: "px-3 py-1" },
    active: { true: "bg-paper font-medium text-ink shadow-sm", false: "text-ink-muted hover:text-ink" },
    iconOnly: { true: "px-0 w-7", false: "" },
  },
  defaultVariants: { size: "sm", active: false, iconOnly: false },
});

export interface SegmentedOption<V extends string> {
  value: V;
  label: React.ReactNode;
  icon?: React.ReactNode;
  /** Accessible name when `label` is empty (icon-only). */
  title?: string;
}

export interface SegmentedControlProps<V extends string> extends VariantProps<typeof segmentedVariants> {
  options: SegmentedOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** Show only icons (labels become tooltips). */
  iconOnly?: boolean;
  "aria-label"?: string;
  className?: string;
}

/** Single-select pill toggle (view switchers, type filters). */
function SegmentedControl<V extends string>({ options, value, onChange, size, iconOnly, className, ...aria }: SegmentedControlProps<V>) {
  return (
    <div role="group" data-slot="segmented-control" className={cn(segmentedVariants({ size }), className)} {...aria}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          title={o.title ?? (typeof o.label === "string" ? o.label : undefined)}
          className={segmentVariants({ size, active: o.value === value, iconOnly })}
          onClick={() => onChange(o.value)}
        >
          {o.icon}
          {iconOnly ? null : o.label}
        </button>
      ))}
    </div>
  );
}

export { SegmentedControl, segmentedVariants };

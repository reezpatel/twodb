import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "./utils";

const fillVariants = cva("h-full rounded-full", {
  variants: { tone: { neutral: "bg-ink-muted", success: "bg-success", warning: "bg-warning", danger: "bg-destructive" } },
  defaultVariants: { tone: "neutral" },
});

export interface MeterProps extends VariantProps<typeof fillVariants> {
  label: string;
  /** From 0 to 1. Leave it out if it is not known, then there is no bar. */
  part?: number;
  /** Such as `12% used`. */
  value: React.ReactNode;
  hint?: React.ReactNode;
}

/** How much of something is used. */
function Meter({ label, part, value, hint, tone }: MeterProps) {
  const percent = Math.round(Math.min(1, Math.max(0, part ?? 0)) * 100);
  return (
    <div data-slot="meter" className="grid gap-1.5 font-sans">
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="truncate text-ink">{label}</span>
        <span className="shrink-0 tabular-nums text-ink-muted">{value}</span>
      </div>
      {part === undefined ? null : (
        <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 overflow-hidden rounded-full bg-ink/10">
          <div className={cn(fillVariants({ tone }))} style={{ width: `${percent}%` }} />
        </div>
      )}
      {hint ? <span className="text-xs text-ink-muted">{hint}</span> : null}
    </div>
  );
}

export { Meter };

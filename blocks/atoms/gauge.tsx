import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "../src/utils";

const gaugeVariants = cva("mx-auto grid w-full content-start justify-items-center gap-1 text-center", {
  variants: { size: { sm: "max-w-24", md: "max-w-40", lg: "max-w-56" } },
  defaultVariants: { size: "md" },
});
const arcVariants = cva("", {
  variants: { tone: { neutral: "stroke-ink-muted", info: "stroke-info", success: "stroke-success", warning: "stroke-warning", danger: "stroke-destructive" } },
  defaultVariants: { tone: "neutral" },
});
const valueLook = { sm: "typ-body-bold leading-4", md: "typ-heading-3 leading-6", lg: "typ-title" };

export interface GaugeProps extends VariantProps<typeof gaugeVariants>, VariantProps<typeof arcVariants> {
  /** Below the arc. */
  label: string;
  /** From 0 to 1. If it is not known, use `Meter`. */
  part: number;
  /** In the arc, so it has to be short. The percentage if it is left out. */
  value?: React.ReactNode;
  /** Below the value, such as `used`. */
  caption?: string;
  hint?: React.ReactNode;
}

/** How much of something is used, as a half circle. It becomes narrower with its place. */
export function Gauge({ label, part, value, caption, hint, tone, size }: GaugeProps) {
  const percent = Math.round(Math.min(1, Math.max(0, part)) * 100);
  const arc = "M 6 50 A 44 44 0 0 1 94 50";
  return (
    <div data-slot="gauge" className={cn(gaugeVariants({ size }))}>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}%${caption ? ` ${caption}` : ""}`} className="relative w-full">
        <svg viewBox="0 0 100 54" aria-hidden fill="none" strokeWidth={8} strokeLinecap="round" className="block w-full">
          <path d={arc} className="stroke-ink/10" />
          {/* Without a length, its round end would still be a dot. */}
          {percent ? <path d={arc} pathLength={100} strokeDasharray={`${percent} 200`} className={cn(arcVariants({ tone }))} /> : null}
        </svg>
        <div className="absolute inset-x-0 bottom-0 grid justify-items-center">
          <span className={cn("tabular-nums", valueLook[size ?? "md"])}>{value ?? `${percent}%`}</span>
          {caption ? <span className="typ-hint leading-3.5">{caption}</span> : null}
        </div>
      </div>
      <span className="typ-body max-w-full truncate leading-5" title={label}>{label}</span>
      {hint ? <span className="typ-caption">{hint}</span> : null}
    </div>
  );
}

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const barVariants = cva("absolute overflow-hidden rounded-sm text-left text-[11px] text-white outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { kind: { ticket: "top-1.5 h-5 leading-5" } },
  defaultVariants: { kind: "ticket" },
});

export interface TimelineBarProps extends Omit<React.ComponentProps<"button">, "color">, VariantProps<typeof barVariants> {
  left: number;
  width: number;
  color: string;
  opacity?: number;
  /** 0..1 progress overlay. */
  progress?: number | null;
}

/** Absolutely positioned bar in a timeline row. */
export function TimelineBar({ left, width, color, opacity = 0.9, progress, kind, style, children, ...props }: TimelineBarProps) {
  return (
    <button type="button" className={barVariants({ kind })} style={{ left, width, background: color, opacity, ...style }} {...props}>
      {progress != null ? <span className="absolute inset-y-0 left-0 bg-black/25" style={{ width: `${progress * 100}%` }} /> : null}
      {children}
    </button>
  );
}

const milestoneVariants = cva("absolute top-7 h-6 truncate rounded-sm px-1.5 text-left text-[11px] leading-6 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", {
  variants: { state: { active: "bg-ion-deep/25 text-ink", idle: "bg-paper-grid text-ink-muted" } },
  defaultVariants: { state: "idle" },
});

export interface TimelineMilestoneProps extends React.ComponentProps<"button">, VariantProps<typeof milestoneVariants> {
  left: number;
  width: number;
}

export function TimelineMilestone({ left, width, state, style, ...props }: TimelineMilestoneProps) {
  return <button type="button" className={milestoneVariants({ state })} style={{ left, width, ...style }} {...props} />;
}

const labelVariants = cva("sticky left-0 z-10 flex shrink-0 items-center gap-1.5 truncate border-r border-outline bg-paper px-3 text-left text-sm", {
  variants: { indent: { true: "pl-8", false: "font-medium" } },
  defaultVariants: { indent: false },
});

export interface TimelineRowLabelProps extends React.ComponentProps<"button">, VariantProps<typeof labelVariants> {
  labelWidth: number;
}

export function TimelineRowLabel({ labelWidth, indent, style, ...props }: TimelineRowLabelProps) {
  return <button type="button" className={cn(labelVariants({ indent }))} style={{ width: labelWidth, ...style }} {...props} />;
}

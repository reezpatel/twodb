import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

export const BADGE_TONES = ["info", "danger", "success", "warning", "neutral", "solid"] as const;
export type BadgeTone = (typeof BADGE_TONES)[number];

/**
 * Badge — a subtler, squarer sibling of Chip for inline metadata (provider
 * tags, space names, model markers) where the Chip's pill shape and 15px
 * weight read too loud. Static by design (no button semantics): metadata
 * labels aren't interactive.
 */
const badgeVariants = cva(
  "inline-flex max-w-full items-center gap-1 border font-normal leading-none transition-colors disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      tone: {
        neutral: "border-stone-hatch bg-paper text-ink-muted",
        info: "border-info/25 bg-info/[0.07] text-info",
        danger: "border-destructive/25 bg-destructive/[0.07] text-destructive",
        success: "border-success/25 bg-success/[0.07] text-success",
        warning: "border-warning/25 bg-warning/[0.07] text-warning",
        solid: "border-ink bg-ink text-paper",
      },
      size: {
        sm: "h-6 px-2 text-xs",
        md: "h-7 px-2.5 text-[13px]",
      },
      shape: { square: "rounded-[4px]", pill: "rounded-full" },
      font: { sans: "font-sans", mono: "font-mono" },
      casing: { normal: "", upper: "uppercase tracking-wide" },
      /** `short` leaves room for what is beside it, such as a name in a toolbar. */
      width: { auto: "", short: "min-w-0 max-w-32" },
    },
    defaultVariants: {
      tone: "neutral",
      size: "md",
      shape: "square",
      font: "sans",
      casing: "normal",
    },
  },
);

export interface BadgeProps extends Omit<React.ComponentProps<"span">, "children">, VariantProps<typeof badgeVariants> {
  /** Optional leading glyph — an icon, a dot, anything small. */
  icon?: React.ReactNode;
  children?: React.ReactNode;
}

function Badge({ className, tone = "neutral", size, shape, font, casing, width, icon, children, ...props }: BadgeProps) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ tone, size, shape, font, casing, width }), className)} {...props}>
      {icon ? (
        <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5">
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 truncate leading-normal">{children}</span>
    </span>
  );
}

export { Badge, badgeVariants };

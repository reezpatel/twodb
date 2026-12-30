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
  "typ-body inline-flex max-w-full items-center gap-1 border leading-none transition-colors disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      tone: {
        neutral: "border-stone-hatch bg-paper typ-body-muted",
        info: "border-info/25 bg-info/[0.07] typ-info-body",
        danger: "border-destructive/25 bg-destructive/[0.07] typ-danger-body",
        success: "border-success/25 bg-success/[0.07] typ-success-body",
        warning: "border-warning/25 bg-warning/[0.07] typ-warning-body",
        solid: "border-ink bg-ink typ-body-bold-inverse",
      },
      size: {
        /** For two or three letters in a dense list. Two letters are equally wide, whichever they are. */
        xs: "typ-tag h-4 min-w-6 justify-center gap-0.5 px-0.5 [&_svg]:size-2.5",
        sm: "typ-hint h-5 gap-1 px-1.5 [&_svg]:size-3",
        md: "typ-chip h-6 px-2 [&_svg]:size-3",
        lg: "typ-chip h-7 px-2.5",
      },
      shape: { square: "rounded-[4px]", pill: "rounded-full" },
      font: { sans: "typ-chip ", mono: "typ-code " },
      casing: { normal: "", upper: "uppercase tracking-wide" },
      /** `short` leaves room for what is beside it, such as a name in a toolbar. */
      width: { auto: "", short: "min-w-0 max-w-32" },
    },
    defaultVariants: {
      tone: "solid",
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
  /** Softens the border and fill without reducing text contrast. */
  subtle?: boolean;
  children?: React.ReactNode;
}

function Badge({ className, tone = "neutral", size, shape, font, casing, width, icon, subtle = false, children, ...props }: BadgeProps) {
  return (
    <span data-slot="badge" data-subtle={subtle || undefined} className={cn(badgeVariants({ tone, size, shape, font, casing, width }), subtle && "border-current/50 bg-current/[0.035]", className)} {...props}>
      {icon ? (
        <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5">
          {icon}
        </span>
      ) : null}
      <span role="presentation" className="min-w-0 truncate leading-normal">{children}</span>
    </span>
  );
}

export { Badge, badgeVariants };

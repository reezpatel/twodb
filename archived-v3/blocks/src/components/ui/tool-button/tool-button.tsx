import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronRight } from "lucide-react";
import { cn } from "../../../lib/utils";

const toolButtonVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center text-ink outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep disabled:pointer-events-none disabled:opacity-35 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      size: { sm: "size-7", md: "size-8", lg: "size-9" },
      shape: { round: "rounded-full", soft: "rounded-lg" },
      active: { true: "bg-ink text-paper", false: "hover:bg-paper-grid" },
    },
    defaultVariants: { size: "md", shape: "round", active: false },
  },
);

export interface ToolButtonProps extends Omit<React.ComponentProps<"button">, "title">, VariantProps<typeof toolButtonVariants> {
  /** Accessible name + tooltip. */
  label: string;
  /** Show the "opens a flyout" chevron; `aria-expanded` follows `active`. */
  flyout?: boolean;
}

/** Toolbar / tool-dock icon button with an inverted "armed" state. */
function ToolButton({ label, size, shape, active, flyout, className, children, type = "button", ...props }: ToolButtonProps) {
  return (
    <button
      type={type}
      title={label}
      aria-label={label}
      aria-expanded={flyout ? !!active : undefined}
      data-slot="tool-button"
      className={cn(toolButtonVariants({ size, shape, active }), className)}
      {...props}
    >
      {children}
      {flyout ? <ChevronRight className={cn("absolute -right-0.5 bottom-0 size-2.5", active ? "text-paper" : "text-ink-muted")} /> : null}
    </button>
  );
}

export { ToolButton, toolButtonVariants };

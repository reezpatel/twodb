import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const floatingPanelVariants = cva("flex border shadow-lg", {
  variants: {
    shape: {
      /** Rounded strip for tool buttons. */
      pill: "items-center gap-0.5 rounded-full px-1.5 py-1",
      /** Small rounded box. */
      box: "rounded-lg p-1",
      /** Side panel / inspector. */
      panel: "flex-col gap-3 overflow-auto rounded-md p-3",
      /** Bare rounded surface (e.g. around a minimap). */
      bare: "rounded-lg",
    },
    direction: { row: "", col: "flex-col" },
    tone: { light: "border-outline bg-popover text-ink", dark: "border-outline bg-ink text-paper shadow-xl" },
    disabled: { true: "pointer-events-none opacity-60", false: "" },
  },
  defaultVariants: { shape: "box", direction: "row", tone: "light", disabled: false },
});

export interface FloatingPanelProps extends React.ComponentProps<"div">, VariantProps<typeof floatingPanelVariants> {}

/** Elevated surface that floats over a canvas. Position it with a wrapper. */
function FloatingPanel({ shape, direction, tone, disabled, className, ...props }: FloatingPanelProps) {
  return <div data-slot="floating-panel" className={cn(floatingPanelVariants({ shape, direction, tone, disabled }), className)} {...props} />;
}

export { FloatingPanel, floatingPanelVariants };

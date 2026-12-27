import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Popover as PopoverPrimitive } from "radix-ui";
import { cn } from "./utils";

function Popover(props: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}
function PopoverTrigger(props: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}
function PopoverAnchor(props: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

const popoverContentVariants = cva(
  "z-50 max-h-(--radix-popover-content-available-height) max-w-(--radix-popover-content-available-width) overflow-auto overscroll-contain rounded-lg border border-outline bg-popover typ-body shadow-xl outline-none",
  {
    variants: {
      size: {
        sm: "w-56",
        md: "w-72",
        lg: "w-80",
        xl: "w-96",
        auto: "w-auto",
        /** For a form, up to the width of a phone. */
        wide: "w-[min(36rem,calc(100vw-1rem))]",
      },
      padding: { none: "p-0", sm: "p-2", md: "p-4" },
    },
    defaultVariants: { size: "md", padding: "sm" },
  },
);

export const POPOVER_PLACEMENTS = [
  "top-start", "top-center", "top-end",
  "right-start", "right-center", "right-end",
  "bottom-start", "bottom-center", "bottom-end",
  "left-start", "left-center", "left-end",
] as const;
export type PopoverPlacement = (typeof POPOVER_PLACEMENTS)[number];
type PopoverSide = "top" | "right" | "bottom" | "left";
type PopoverAlign = "start" | "center" | "end";

export interface PopoverContentProps extends React.ComponentProps<typeof PopoverPrimitive.Content>, VariantProps<typeof popoverContentVariants> {
  /** Trigger-relative position. The suffix aligns the popover's corresponding edge. */
  placement?: PopoverPlacement;
}

/** Split a placement without allowing it to overwrite explicit side/align props. */
function requestedPosition(placement: PopoverPlacement, side?: PopoverSide, align?: PopoverAlign): { side: PopoverSide; align: PopoverAlign } {
  const [placedSide, placedAlign] = placement.split("-") as [PopoverSide, PopoverAlign];
  return { side: side ?? placedSide, align: align ?? placedAlign };
}

function PopoverContent({
  className,
  size,
  padding,
  placement = "bottom-start",
  side,
  align,
  sideOffset = 4,
  collisionPadding = 8,
  avoidCollisions = true,
  sticky = "always",
  ...props
}: PopoverContentProps) {
  const position = requestedPosition(placement, side, align);
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        data-placement={placement}
        {...position}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        avoidCollisions={avoidCollisions}
        sticky={sticky}
        className={cn(popoverContentVariants({ size, padding }), className)}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverTrigger, PopoverAnchor, PopoverContent, popoverContentVariants };

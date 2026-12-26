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

const popoverContentVariants = cva("z-50 rounded-lg border border-outline bg-popover text-ink shadow-xl outline-none", {
  variants: {
    size: { sm: "w-56", md: "w-72", lg: "w-80", xl: "w-96", auto: "w-auto", /** For a form, up to the width of a phone. */ wide: "w-[min(36rem,calc(100vw-1rem))]" },
    padding: { none: "p-0 overflow-hidden", sm: "p-2", md: "p-4" },
  },
  defaultVariants: { size: "md", padding: "sm" },
});

export interface PopoverContentProps extends React.ComponentProps<typeof PopoverPrimitive.Content>, VariantProps<typeof popoverContentVariants> {}

function PopoverContent({ className, size, padding, align = "start", sideOffset = 4, ...props }: PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content data-slot="popover-content" align={align} sideOffset={sideOffset} className={cn(popoverContentVariants({ size, padding }), className)} {...props} />
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverTrigger, PopoverAnchor, PopoverContent, popoverContentVariants };

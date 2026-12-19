import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "../../../../lib/utils";

const switchVariants = cva(
  "peer inline-flex shrink-0 items-center rounded-full border border-outline bg-paper transition-colors outline-none data-[state=checked]:border-ink data-[state=checked]:bg-ink focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
  {
    variants: {
      size: {
        sm: "h-5 w-8",
        md: "h-6 w-10",
      },
    },
    defaultVariants: { size: "md" },
  },
);

const switchThumbVariants = cva("pointer-events-none block rounded-full bg-ink transition-transform data-[state=checked]:bg-paper", {
  variants: {
    size: {
      sm: "size-3 translate-x-0.5 data-[state=checked]:translate-x-[14px]",
      md: "size-4 translate-x-0.5 data-[state=checked]:translate-x-[18px]",
    },
  },
  defaultVariants: { size: "md" },
});

export interface SwitchProps extends React.ComponentProps<typeof SwitchPrimitive.Root>, VariantProps<typeof switchVariants> {}

export function Switch({ className, size, ...props }: SwitchProps) {
  return (
    <SwitchPrimitive.Root data-slot="switch" className={cn(switchVariants({ size }), className)} {...props}>
      <SwitchPrimitive.Thumb className={switchThumbVariants({ size })} />
    </SwitchPrimitive.Root>
  );
}

export { switchVariants };

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "./utils";

const switchVariants = cva(
  "peer inline-flex shrink-0 items-center rounded-full bg-elevation-3 p-[2px] outline-none transition-colors data-[state=checked]:bg-ion-deep/80 focus-visible:outline-1 focus-visible:outline-[color-mix(in_srgb,var(--ion-deep)_50%,transparent)] focus-visible:outline-offset-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
  {
    variants: {
      size: { sm: "h-4 w-7", md: "h-5 w-9" },
    },
    defaultVariants: { size: "md" },
  },
);

const switchThumbVariants = cva("pointer-events-none block h-full aspect-square rounded-full bg-elevation-6 shadow-sm transition-transform duration-150 ease-out motion-reduce:transition-none", {
  variants: {
    size: {
      sm: "translate-x-0 data-[state=checked]:translate-x-3",
      md: "translate-x-0 data-[state=checked]:translate-x-4",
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

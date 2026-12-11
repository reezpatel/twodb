import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "../../../lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-sm border font-sans font-medium tracking-normal whitespace-nowrap transition-colors outline-none active:translate-y-px focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary: "border-ink bg-ink text-paper hover:bg-ink/90",
        secondary: "border-outline bg-stone text-ink hover:bg-paper-grid",
        ghost: "border-transparent bg-transparent text-ink hover:bg-stone",
        info: "border-info bg-info text-info-foreground hover:bg-info/90",
        danger: "border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90",
        success: "border-success bg-success text-success-foreground hover:bg-success/90",
        warning: "border-warning bg-warning text-warning-foreground hover:bg-warning/90",
        /** Looks like a compact text field (picker triggers). */
        control: "border-ink/20 bg-transparent text-ink hover:bg-stone/50",
        outlineDanger: "border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10",
        outlineWarning: "border-amber-500 bg-transparent text-amber-600 hover:bg-amber-500/10",
        overlay: "border-white/0 bg-white/10 text-white backdrop-blur hover:bg-white/20",
        light: "border-white bg-white text-black hover:bg-white/90",
        soft: "border-transparent bg-ink/[0.05] text-ink hover:bg-ink/10",
        quiet: "border-transparent bg-transparent text-ink-muted hover:bg-stone hover:text-ink",
        outline: "border-outline bg-transparent text-ink-muted hover:bg-stone hover:text-ink",
        selected: "border-ink bg-transparent text-ink hover:bg-stone",
        link: "border-transparent bg-transparent text-ink underline decoration-outline underline-offset-2 hover:bg-stone",
        tab: "relative border-transparent bg-transparent text-ink-muted hover:bg-ink/[0.05] hover:text-ink",
        tabActive: "relative border-transparent bg-transparent text-ink hover:bg-ink/[0.05] after:absolute after:inset-x-2 after:-bottom-[5px] after:h-[2px] after:rounded-full after:bg-ink",
        dashed: "border-dashed border-outline bg-transparent text-ink-muted hover:bg-ink/[0.03] hover:text-ink",
        accent: "border-transparent bg-transparent text-ion-deep hover:bg-stone",
        /** Borderless inline trigger (property pickers, text actions). */
        subtle: "border-transparent bg-transparent text-ink hover:bg-paper-grid",
        muted: "border-transparent bg-transparent text-ink-muted hover:bg-paper-grid hover:text-ink",
      },
      width: {
        auto: "",
        full: "w-full",
      },
      align: {
        center: "",
        start: "justify-start text-left",
      },
      size: {
        xs: "h-auto gap-1 px-1.5 py-0.5 text-xs font-normal",
        field: "h-auto min-h-7 max-w-full gap-1.5 px-2 py-1 text-sm font-normal",
        compact: "h-8 px-3 text-[12px] leading-5",
        sm: "h-7 px-4 text-[13px] leading-5 has-[>svg:first-child]:ps-3",
        md: "h-9 px-5 text-[15px] leading-5 has-[>svg:first-child]:ps-4",
        lg: "h-11 px-6 text-[17px] leading-6 has-[>svg:first-child]:ps-5",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
      width: "auto",
      align: "center",
    },
  },
);

export interface ButtonProps extends React.ComponentProps<"button">, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

function Button({ className, variant = "primary", size = "md", width = "auto", align = "center", asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";

  return <Comp data-slot="button" data-variant={variant} data-size={size} className={cn(buttonVariants({ variant, size, width, align, className }))} {...props} />;
}

export { Button, buttonVariants };

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const iconButtonVariants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-md outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none",
  {
    variants: {
      variant: {
        ghost: "text-ink-muted hover:bg-stone hover:text-ink",
        danger: "text-ink-muted hover:bg-destructive/10 hover:text-destructive",
        accent: "text-ion-deep hover:bg-stone",
        solid: "bg-ink text-paper hover:bg-ink/90",
        outline: "border border-outline bg-paper text-ink hover:bg-stone active:scale-90",
        overlay: "rounded-[6px] bg-black/40 text-white backdrop-blur hover:bg-black/60 active:scale-90",
        floating: "rounded-full bg-ink text-paper shadow-lg hover:bg-ink/90 active:scale-95",
        scrim: "rounded-[6px] bg-paper/90 text-ink-muted hover:text-ink",
      },
      size: {
        sm: "size-6 [&_svg]:size-3.5",
        md: "size-7 [&_svg]:size-4",
        lg: "size-9 [&_svg]:size-5",
        xl: "size-12 [&_svg]:size-5",
        fab: "size-14 [&_svg]:size-6",
        xxl: "size-10 [&_svg]:size-5",
      },
      active: { true: "bg-stone text-ink", false: "" },
      shape: { square: "", circle: "rounded-full" },
    },
    defaultVariants: { variant: "ghost", size: "md", active: false, shape: "square" },
  },
);

export interface IconButtonProps extends Omit<React.ComponentProps<"button">, "title">, VariantProps<typeof iconButtonVariants> {
  /** Accessible name + tooltip (required: the button has no text). */
  label: string;
}

/** Icon-only button. Always labelled. */
function IconButton({ label, variant, size, active, shape, className, type = "button", ...props }: IconButtonProps) {
  return <button type={type} title={label} aria-label={label} data-slot="icon-button" className={cn(iconButtonVariants({ variant, size, active, shape }), className)} {...props} />;
}

export { IconButton, iconButtonVariants };

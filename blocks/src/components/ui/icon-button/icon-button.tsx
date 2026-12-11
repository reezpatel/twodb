import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const iconButtonVariants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-md outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none",
  {
    variants: {
      variant: {
        ghost: "text-ink-muted hover:bg-stone hover:text-ink",
        danger: "text-ink-muted hover:bg-destructive/10 hover:text-destructive",
        solid: "bg-ink text-paper hover:bg-ink/90",
      },
      size: {
        sm: "size-6 [&_svg]:size-3.5",
        md: "size-7 [&_svg]:size-4",
        lg: "size-9 [&_svg]:size-5",
      },
      active: { true: "bg-stone text-ink", false: "" },
    },
    defaultVariants: { variant: "ghost", size: "md", active: false },
  },
);

export interface IconButtonProps extends Omit<React.ComponentProps<"button">, "title">, VariantProps<typeof iconButtonVariants> {
  /** Accessible name + tooltip (required: the button has no text). */
  label: string;
}

/** Icon-only button. Always labelled. */
function IconButton({ label, variant, size, active, className, type = "button", ...props }: IconButtonProps) {
  return <button type={type} title={label} aria-label={label} data-slot="icon-button" className={cn(iconButtonVariants({ variant, size, active }), className)} {...props} />;
}

export { IconButton, iconButtonVariants };

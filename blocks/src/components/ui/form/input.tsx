import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const inputVariants = cva(
  [
    "flex w-full min-w-0 rounded-sm border border-outline bg-paper text-ink outline-none transition-colors",
    "placeholder:text-ink-muted",
    "focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
    "aria-invalid:border-destructive aria-invalid:focus-visible:outline-destructive",
  ],
  {
    variants: {
      size: {
        sm: "h-7 px-2 text-xs leading-4",
        md: "h-9 px-3 py-1 text-[15px] leading-5",
        lg: "h-11 px-4 text-[17px] leading-6",
      },
      font: { sans: "font-sans", mono: "font-mono" },
      /** Borderless, transparent: for titles edited in place. */
      appearance: { box: "", bare: "border-transparent bg-transparent px-0 focus-visible:outline-0" },
      span: { full: "w-full", auto: "w-auto", xs: "w-24", sm: "w-40", md: "w-56", lg: "w-72" },
    },
    defaultVariants: { size: "md", font: "sans", appearance: "box", span: "full" },
  },
);

export interface InputProps extends Omit<React.ComponentProps<"input">, "size">, VariantProps<typeof inputVariants> {}

function Input({ className, type, size, font, appearance, span, ...props }: InputProps) {
  return <input type={type} data-slot="input" className={cn(inputVariants({ size, font, appearance, span }), className)} {...props} />;
}

export { Input, inputVariants };

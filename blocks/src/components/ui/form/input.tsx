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
        xs: "h-6 px-1 text-[13px] leading-4",
        sm: "h-7 px-2 text-xs leading-4",
        compact: "h-8 px-2.5 text-[13px] leading-5",
        md: "h-9 px-3 py-1 text-[15px] leading-5",
        title: "h-8 px-0 text-[20px] leading-7 font-bold tracking-[-0.01em]",
        lg: "h-11 px-4 text-[17px] leading-6",
        heading: "h-auto py-0 text-2xl font-semibold leading-8 tracking-tight",
      },
      font: { sans: "font-sans", mono: "font-mono" },
      /** Borderless, transparent: for titles edited in place. */
      numeric: { true: "tabular-nums", false: "" },
      appearance: {
        box: "",
        bare: "border-transparent bg-transparent px-0 focus-visible:outline-0",
        /** Filled, borderless (search fields inside popovers). */
        soft: "border-transparent bg-ink/[0.04] focus-visible:outline-0",
        /** Fills a table cell being edited in place. */
        cell: "rounded-none border-transparent bg-paper shadow-[inset_0_0_0_2px_var(--ion-deep)] focus-visible:outline-0",
        /** Compact in-place editor drawn over a canvas node (ion border, popover surface). */
        inline: "h-full min-h-0 border-ion-deep bg-popover px-1.5 py-0 text-xs focus-visible:outline-0",
      },
      /** Text treatment for in-place edited values. */
      emphasis: { normal: "", strong: "font-medium", done: "text-ink-muted line-through" },
      span: { full: "w-full", auto: "w-auto", xs: "w-24", sm: "w-40", md: "w-56", lg: "w-72" },
    },
    defaultVariants: { size: "md", font: "sans", appearance: "box", emphasis: "normal", span: "full" },
  },
);

export interface InputProps extends Omit<React.ComponentProps<"input">, "size">, VariantProps<typeof inputVariants> {}

function Input({ className, type, size, font, appearance, emphasis, span, numeric, ...props }: InputProps) {
  return <input type={type} data-slot="input" className={cn(inputVariants({ size, font, appearance, emphasis, span, numeric }), className)} {...props} />;
}

export { Input, inputVariants };

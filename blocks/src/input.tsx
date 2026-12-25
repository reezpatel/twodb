import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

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
        md: "h-8 px-3 py-1 text-[13px] leading-5",
        title: "h-8 px-0 text-[20px] leading-7 font-bold tracking-[-0.01em]",
        lg: "h-10 px-4 text-[15px] leading-6",
        heading: "h-auto py-0 text-2xl font-semibold leading-8 tracking-tight",
      },
      font: { sans: "font-sans", mono: "font-mono" },
      /** Borderless, transparent: for titles edited in place. */
      numeric: { true: "tabular-nums", false: "" },
      appearance: {
        box: "",
        bare: "border-transparent bg-transparent px-0 focus-visible:outline-0",
        /** Bordered like `box`, but with a filled background instead of the page color. */
        filled: "bg-elevation-3 hover:bg-elevation-4",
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

const inputAdornmentVariants = cva("absolute inset-y-0 flex items-center text-ink-muted [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4", {
  variants: {
    side: {
      start: "pointer-events-none start-0 ps-2.5",
      /** End adornments may hold an interactive control (clear, reveal password). */
      end: "pointer-events-none end-0 pe-2.5 [&_button]:pointer-events-auto",
    },
  },
});

const inputWrapperVariants = cva("relative block", {
  variants: { span: { full: "w-full", auto: "w-auto", xs: "w-24 shrink-0", sm: "w-40 shrink-0", md: "w-56 shrink-0", lg: "w-72 shrink-0" } },
  defaultVariants: { span: "full" },
});

/** Extra inline padding so text clears the adornment. */
const ADORNMENT_PADDING = {
  start: { xs: "ps-6", sm: "ps-7", compact: "ps-8", md: "ps-8", lg: "ps-10" },
  end: { xs: "pe-6", sm: "pe-7", compact: "pe-8", md: "pe-8", lg: "pe-10" },
} as const;

export interface InputProps extends Omit<React.ComponentProps<"input">, "size" | "prefix">, VariantProps<typeof inputVariants> {
  /** Icon (or short text) shown inside the field, before the value. */
  startIcon?: React.ReactNode;
  /** Icon (or control) shown inside the field, after the value. */
  endIcon?: React.ReactNode;
  ref?: React.Ref<HTMLInputElement>;
}

function Input({ ref, className, type, size, font, appearance, emphasis, span, numeric, startIcon, endIcon, ...props }: InputProps) {
  if (!startIcon && !endIcon) {
    return <input ref={ref} type={type} data-slot="input" className={cn(inputVariants({ size, font, appearance, emphasis, span, numeric }), className)} {...props} />;
  }
  const key = (size ?? "md") as keyof typeof ADORNMENT_PADDING.start;
  const pad = ADORNMENT_PADDING.start[key] !== undefined ? key : "md";
  return (
    <span data-slot="input-wrapper" className={inputWrapperVariants({ span })}>
      <input
        ref={ref}
        type={type}
        data-slot="input"
        className={cn(inputVariants({ size, font, appearance, emphasis, span: "full", numeric }), startIcon && ADORNMENT_PADDING.start[pad], endIcon && ADORNMENT_PADDING.end[pad], className)}
        {...props}
      />
      {startIcon ? <span data-slot="input-start" className={inputAdornmentVariants({ side: "start" })}>{startIcon}</span> : null}
      {endIcon ? <span data-slot="input-end" className={inputAdornmentVariants({ side: "end" })}>{endIcon}</span> : null}
    </span>
  );
}

export { Input, inputVariants };

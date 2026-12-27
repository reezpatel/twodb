import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const inputVariants = cva(
  [
    "flex w-full min-w-0 rounded-sm border border-outline bg-elevation-4 typ-body outline-none transition-[background-color,border-color]",
    "placeholder:typ-hint",
    "focus-visible:outline-1 focus-visible:outline-[color-mix(in_srgb,var(--ion-deep)_50%,transparent)] focus-visible:outline-offset-1",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
    "aria-invalid:border-destructive aria-invalid:focus-visible:outline-0",
  ],
  {
    variants: {
      size: {
        xs: "typ-body h-6 px-1 leading-4",
        sm: "typ-code h-7 px-2 leading-4",
        compact: "typ-body h-8 px-2.5 leading-5",
        md: "typ-body h-8 px-3 py-1 leading-5",
        title: "typ-heading-3 h-8 px-0 leading-7 tracking-[-0.01em]",
        lg: "typ-base h-10 px-4 leading-6",
        heading: "typ-heading-2 h-auto py-0 leading-8 tracking-tight",
      },
      font: { sans: "typ-body ", mono: "typ-code " },
      /** Borderless, transparent: for titles edited in place. */
      numeric: { true: "tabular-nums", false: "" },
      appearance: {
        box: "bg-elevation-4",
        bare: "border-transparent bg-transparent px-0 focus-visible:outline-0",
        /** Explicit alias for the default lighter filled appearance. */
        filled: "bg-elevation-4",
        /** Filled, borderless (search fields inside popovers). */
        soft: "border-transparent bg-ink/[0.04] hover:bg-ink/[0.04] focus-visible:outline-0",
        /** Fills a table cell being edited in place. */
        cell: "rounded-none border-transparent bg-paper hover:bg-paper shadow-[inset_0_0_0_2px_var(--ion-deep)] focus-visible:outline-0",
        /** Compact in-place editor drawn over a canvas node (ion border, popover surface). */
        inline: "typ-code h-full min-h-0 border-ion-deep bg-popover px-1.5 py-0 hover:bg-popover focus-visible:outline-0",
      },
      /** Text treatment for in-place edited values. */
      emphasis: { normal: "", strong: "typ-body-bold ", done: "typ-hint line-through" },
      span: { full: "w-full", auto: "w-auto", xs: "w-24", sm: "w-40", md: "w-56", lg: "w-72" },
    },
    defaultVariants: { size: "md", font: "sans", appearance: "box", emphasis: "normal", span: "full" },
  },
);

const inputAdornmentVariants = cva("absolute inset-y-0 flex items-center typ-hint [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4", {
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

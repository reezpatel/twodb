import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronDown } from "lucide-react";
import { cn } from "../../../lib/utils";

const selectVariants = cva(
  "w-full min-w-0 appearance-none rounded-sm border border-outline bg-paper font-sans text-ink outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45 aria-invalid:border-destructive",
  {
    variants: {
      size: {
        sm: "h-7 ps-3 pe-8 text-[13px]",
        compact: "h-8 ps-2.5 pe-8 text-[13px]",
        md: "h-9 ps-3 pe-9 text-[15px]",
        lg: "h-11 ps-4 pe-10 text-[17px]",
      },
    },
    defaultVariants: { size: "md" },
  },
);

const selectSpanVariants = cva("relative block", {
  variants: { span: { full: "w-full", auto: "w-auto", xs: "w-24 shrink-0", sm: "w-36 shrink-0", md: "w-40 shrink-0", lg: "w-56 shrink-0" } },
  defaultVariants: { span: "full" },
});

export interface SelectProps extends Omit<React.ComponentProps<"select">, "size">, VariantProps<typeof selectVariants>, VariantProps<typeof selectSpanVariants> {}

/** Native `<select>` with the blocks input look. Pass `<option>` children. */
function Select({ className, size, span, children, ...props }: SelectProps) {
  return (
    <span data-slot="select" className={selectSpanVariants({ span })}>
      <select className={cn(selectVariants({ size }), className)} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
    </span>
  );
}

export { Select, selectVariants };

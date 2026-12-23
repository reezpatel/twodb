import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronDown } from "lucide-react";
import { cn } from "../../../../lib/utils";

const nativeSelectVariants = cva(
  "w-full min-w-0 appearance-none rounded-sm border border-outline bg-paper font-sans text-ink outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45 aria-invalid:border-destructive",
  {
    variants: {
      size: {
        sm: "h-7 ps-3 pe-8 text-[13px]",
        compact: "h-8 ps-2.5 pe-8 text-[13px]",
        md: "h-8 ps-3 pe-9 text-[13px]",
        lg: "h-10 ps-4 pe-10 text-[15px]",
      },
    },
    defaultVariants: { size: "md" },
  },
);

const nativeSelectSpanVariants = cva("relative block", {
  variants: { span: { full: "w-full", auto: "w-auto", xs: "w-24 shrink-0", sm: "w-36 shrink-0", md: "w-40 shrink-0", lg: "w-56 shrink-0" } },
  defaultVariants: { span: "full" },
});

export interface NativeSelectProps extends Omit<React.ComponentProps<"select">, "size">, VariantProps<typeof nativeSelectVariants>, VariantProps<typeof nativeSelectSpanVariants> {}

/** Native `<select>` (legacy; prefer `Select`) with the blocks input look. Pass `<option>` children. */
function NativeSelect({ className, size, span, children, ...props }: NativeSelectProps) {
  return (
    <span data-slot="native-select" className={nativeSelectSpanVariants({ span })}>
      <select className={cn(nativeSelectVariants({ size }), className)} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
    </span>
  );
}

export { NativeSelect, nativeSelectVariants };

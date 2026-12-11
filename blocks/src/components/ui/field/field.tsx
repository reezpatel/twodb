import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { Label } from "../form/label";

const fieldVariants = cva("grid", {
  variants: {
    layout: {
      stacked: "gap-1.5",
      inline: "grid-cols-[minmax(0,10rem)_1fr] items-center gap-3",
    },
    size: { md: "", sm: "" },
  },
  defaultVariants: { layout: "stacked", size: "md" },
});

export interface FieldProps extends Omit<React.ComponentProps<"div">, "children">, VariantProps<typeof fieldVariants> {
  label: React.ReactNode;
  /** Id of the control the label points at. */
  htmlFor?: string;
  hint?: React.ReactNode;
  /** Slot at the right of the label row (e.g. an "Insert variable" button). */
  action?: React.ReactNode;
  error?: React.ReactNode;
  children: React.ReactNode;
}

/** Label + control + optional hint/error, the standard form row. */
function Field({ label, htmlFor, hint, action, error, layout, size, className, children, ...props }: FieldProps) {
  return (
    <div data-slot="field" className={cn(fieldVariants({ layout }), className)} {...props}>
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={htmlFor} className={size === "sm" ? "text-xs font-medium text-ink-muted" : undefined}>
          {label}
        </Label>
        {action}
      </div>
      <div className="grid gap-1">
        {children}
        {hint && !error ? <p className="text-[13px] leading-5 text-ink-muted">{hint}</p> : null}
        {error ? (
          <p role="alert" className="text-[13px] leading-5 text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export { Field, fieldVariants };

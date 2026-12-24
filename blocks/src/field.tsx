import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";
import { Input } from "./input";
import { Label } from "./label";
import { Select } from "./select";
import { Textarea } from "./textarea";

const fieldVariants = cva("grid", {
  variants: {
    layout: {
      stacked: "min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5",
      /** Many small ones below each other, such as those of a ticket. */
      property: "min-h-9 grid-cols-[minmax(0,7rem)_minmax(0,1fr)] items-center gap-2",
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
  const autoId = React.useId();
  let control = children;
  // A lone Input/Select/Textarea child is linked to the label automatically.
  if (!htmlFor && React.isValidElement<{ id?: string }>(children) && (children.type === Input || children.type === Select || children.type === Textarea)) {
    htmlFor = children.props.id ?? autoId;
    control = children.props.id ? children : React.cloneElement(children, { id: htmlFor });
  }
  return (
    <div data-slot="field" className={cn(fieldVariants({ layout }), className)} {...props}>
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={htmlFor} className={size === "sm" ? "text-xs font-medium text-ink-muted" : undefined}>
          {label}
        </Label>
        {action}
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1">
        {control}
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

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";
import { cn } from "./utils";

const chipVariants = cva(
  "typ-body inline-flex max-w-full shrink-0 items-center justify-center gap-1.5 border outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        neutral: "border-outline bg-paper typ-body hover:bg-stone",
        info: "border-info/25 bg-info/[0.07] typ-info-body hover:bg-info/15",
        success: "border-success/25 bg-success/[0.07] typ-success-body hover:bg-success/15",
        warning: "border-warning/25 bg-warning/[0.07] typ-warning-body hover:bg-warning/15",
        danger: "border-destructive/25 bg-destructive/[0.07] typ-danger-body hover:bg-destructive/15",
      },
      size: { xs: "typ-micro h-5 gap-1 px-1 [&_svg]:size-3", sm: "typ-caption h-6 px-2", md: "h-7 px-3", lg: "h-8 px-3.5" },
      selected: { true: "border-ink bg-ink typ-body-bold-inverse hover:bg-ink/90", false: "" },
      shape: { square: "rounded-[4px]", pill: "rounded-full" },
    },
    defaultVariants: { tone: "neutral", size: "md", selected: false, shape: "pill" },
  },
);

export interface ChipProps extends Omit<React.ComponentProps<"button">, "children">, VariantProps<typeof chipVariants> {
  children: React.ReactNode;
  icon?: React.ReactNode;
  dot?: boolean;
  count?: React.ReactNode;
  onRemove?: () => void;
  removeLabel?: string;
  /** Only shows something, such as a state. It is then text and not a button. */
  readOnly?: boolean;
}

/** A compact selectable or removable token. */
function Chip({ children, icon, dot, count, tone, size, selected, shape, onRemove, removeLabel, readOnly, className, ...props }: ChipProps) {
 const type = size === "xs" ? "typ-micro" : size === "sm" ? "typ-chip" : size === "lg" ? "typ-base" : "typ-body";
 if (readOnly)
  return (
   <span role="presentation" data-slot="chip" {...props} className={cn(chipVariants({ tone, size, selected, shape }), size === "sm" ? "typ-chip" : undefined, "pointer-events-none", className)}>
    {dot ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" /> : icon}
    <span role="presentation" className={cn("truncate", selected ? "typ-body-bold-inverse" : type)}>{children}</span>
    {count !== undefined ? <span className="typ-caption pl-1 tabular-nums">{count}</span> : null}
   </span>
  );
 return <button type="button" data-slot="chip" aria-pressed={onRemove ? undefined : (selected ?? undefined)} className={cn(chipVariants({ tone, size, selected, shape }), size === "sm" ? "typ-chip" : undefined, className)} {...props}>{dot ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" /> : icon}{children ? <span role="presentation" className={cn("truncate", selected ? "typ-body-bold-inverse" : type)}>{children}</span> : null}{count !== undefined ? <span className="typ-caption ml-auto pl-1 tabular-nums">{count}</span> : null}{onRemove ? <span role="presentation" aria-label={removeLabel ?? `Remove ${typeof children === "string" ? children : "chip"}`} onClick={(event) => { event.stopPropagation(); onRemove(); }}><X /></span> : null}</button>;
}

export { Chip, chipVariants };


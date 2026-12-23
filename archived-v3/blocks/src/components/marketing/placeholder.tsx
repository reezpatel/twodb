import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * Placeholder — stands in for a screenshot or photo until the real asset exists.
 * Hatched stone surface with a small caption; flat, no shadow.
 */
const placeholderVariants = cva("relative isolate flex items-end overflow-hidden rounded-[10px] bg-stone", {
  variants: {
    ratio: {
      video: "aspect-video",
      wide: "aspect-[2/1]",
      square: "aspect-square",
      portrait: "aspect-[4/5]",
      screen: "aspect-[16/10]",
      free: "",
    },
    hatch: { true: "il-hatch", false: "" },
    border: { none: "", hair: "border border-outline" },
  },
  defaultVariants: { ratio: "video", hatch: true, border: "none" },
});

export interface PlaceholderProps extends React.ComponentProps<"div">, VariantProps<typeof placeholderVariants> {
  /** Short description of what will go here, shown as a caption. */
  label?: React.ReactNode;
}

function Placeholder({ ratio, hatch, border, label, className, children, ...props }: PlaceholderProps) {
  return (
    <div
      data-slot="placeholder"
      role="img"
      aria-label={typeof label === "string" ? label : undefined}
      className={cn(placeholderVariants({ ratio, hatch, border }), className)}
      {...props}
    >
      {children}
      {label ? (
        <span className="m-3 inline-flex items-center gap-2 rounded-[4px] bg-paper px-2 py-1 font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
          <span aria-hidden className="size-1.5 rounded-full bg-pin" />
          {label}
        </span>
      ) : null}
    </div>
  );
}

export { Placeholder, placeholderVariants };

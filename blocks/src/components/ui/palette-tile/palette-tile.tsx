import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const paletteTileVariants = cva(
  "flex min-w-0 flex-col items-center gap-1 rounded-sm border p-1.5 text-center outline-none transition-colors hover:border-outline hover:bg-paper-grid focus-visible:outline-2 focus-visible:outline-ion-deep",
  {
    variants: { active: { true: "border-ion-deep bg-paper-grid ring-1 ring-ion-deep", false: "border-transparent" } },
    defaultVariants: { active: false },
  },
);

export interface PaletteTileProps extends Omit<React.ComponentProps<"button">, "title">, VariantProps<typeof paletteTileVariants> {
  title: string;
  /** Small caption under the preview. */
  caption?: string;
}

/** Palette cell: a preview (children) with an optional caption. Pass drag handlers for drag-to-place. */
function PaletteTile({ title, caption, active, className, children, type = "button", ...props }: PaletteTileProps) {
  return (
    <button type={type} title={title} aria-label={title} data-slot="palette-tile" className={cn(paletteTileVariants({ active }), className)} {...props}>
      <span className="flex h-10 w-full items-center justify-center">{children}</span>
      {caption ? <span className="w-full truncate text-[10px] text-ink-muted">{caption}</span> : null}
    </button>
  );
}

export { PaletteTile, paletteTileVariants };

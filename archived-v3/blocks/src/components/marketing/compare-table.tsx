import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * CompareTable — two-column "You already use → How twodb meets it" list.
 * Rendered as a definition-style list so it stacks on phones.
 */
const compareTableVariants = cva("flex flex-col", {
  variants: {
    divider: { hair: "divide-y divide-outline", none: "gap-3" },
    surface: { none: "", stone: "rounded-[10px] bg-stone px-5 sm:px-6", paper: "rounded-[10px] bg-paper px-5 sm:px-6" },
  },
  defaultVariants: { divider: "hair", surface: "none" },
});

export interface CompareRow {
  left: React.ReactNode;
  right: React.ReactNode;
}

export interface CompareTableProps extends React.ComponentProps<"dl">, VariantProps<typeof compareTableVariants> {
  leftHeading?: React.ReactNode;
  rightHeading?: React.ReactNode;
  rows: CompareRow[];
}

function CompareTable({ divider, surface, leftHeading, rightHeading, rows, className, ...props }: CompareTableProps) {
  return (
    <dl data-slot="compare-table" className={cn(compareTableVariants({ divider, surface }), className)} {...props}>
      {leftHeading || rightHeading ? (
        <div className="hidden grid-cols-[1fr_2fr] gap-6 py-3 sm:grid">
          <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-muted">{leftHeading}</span>
          <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-ink-muted">{rightHeading}</span>
        </div>
      ) : null}
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-1 gap-1 py-4 sm:grid-cols-[1fr_2fr] sm:gap-6">
          <dt className="font-sans text-[15px] font-semibold leading-[22px] text-ink">{r.left}</dt>
          <dd className="font-sans text-[15px] leading-[22px] text-ink-muted">{r.right}</dd>
        </div>
      ))}
    </dl>
  );
}

export { CompareTable, compareTableVariants };

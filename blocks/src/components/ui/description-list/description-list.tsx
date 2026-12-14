import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

const descriptionListVariants = cva("divide-y divide-outline/50", {
  variants: {
    labelWidth: {
      sm: "[&_dt]:w-16",
      md: "[&_dt]:w-24",
      lg: "[&_dt]:w-32",
    },
  },
  defaultVariants: { labelWidth: "sm" },
});

export interface DescriptionItem {
  label: string;
  value: React.ReactNode;
}

export interface DescriptionListProps extends VariantProps<typeof descriptionListVariants> {
  items: DescriptionItem[];
}

/** Label/value rows with dividers. */
function DescriptionList({ items, labelWidth }: DescriptionListProps) {
  return (
    <dl data-slot="description-list" className={descriptionListVariants({ labelWidth })}>
      {items.map((i) => (
        <div key={i.label} className="flex items-baseline gap-3 py-1">
          <dt className="shrink-0 text-xs font-semibold tracking-wider text-ink-muted uppercase">{i.label}</dt>
          <dd className="min-w-0 flex-1 text-sm text-ink">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export { DescriptionList, descriptionListVariants };

import * as React from "react";

export interface DescriptionItem {
  label: string;
  value: React.ReactNode;
}

/** Label/value rows with dividers. */
function DescriptionList({ items }: { items: DescriptionItem[] }) {
  return (
    <dl data-slot="description-list" className="divide-y divide-outline/50">
      {items.map((i) => (
        <div key={i.label} className="flex items-baseline gap-3 py-1">
          <dt className="w-16 shrink-0 text-xs font-semibold tracking-wider text-ink-muted uppercase">{i.label}</dt>
          <dd className="min-w-0 flex-1 text-sm text-ink">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export { DescriptionList };

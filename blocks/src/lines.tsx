import * as React from "react";

/** A line between two parts. */
export function Divider() {
  return <hr data-slot="divider" className="w-full border-0 border-t border-outline" />;
}
/** Entries of any kind below each other, with lines between them. */
export function Lines({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <ul aria-label={label} data-slot="lines" className="flex min-w-0 flex-col divide-y divide-outline [&>li]:min-w-0 [&>li]:py-2.5 [&>li:first-child]:pt-0 [&>li:last-child]:pb-0">
      {React.Children.map(children, (c) => (c === null || c === undefined ? null : <li>{c}</li>))}
    </ul>
  );
}

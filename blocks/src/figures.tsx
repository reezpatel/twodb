import * as React from "react";

export interface FigureProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
}

/** A few numbers next to each other. */
function Figures({ children }: { children: React.ReactNode }) {
  return (
    <dl data-slot="figures" className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-outline bg-outline md:grid-cols-4">
      {children}
    </dl>
  );
}
function Figure({ label, value, hint }: FigureProps) {
  return (
    <div data-slot="figure" className="grid content-start gap-0.5 bg-card px-4 py-3 font-sans">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-ink">{value}</dd>
      {hint ? <dd className="text-xs text-ink-muted">{hint}</dd> : null}
    </div>
  );
}

export { Figures, Figure };

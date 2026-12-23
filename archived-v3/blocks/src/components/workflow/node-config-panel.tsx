import * as React from "react";

export interface NodeConfigPanelProps {
  title?: string;
  /** Node kind shown under the title. */
  kind: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/** Right-hand "Configure step" shell: header + scrolling form body + optional footer. */
function NodeConfigPanel({ title = "Configure step", kind, children, footer }: NodeConfigPanelProps) {
  return (
    <div data-slot="node-config-panel" className="flex h-full flex-col">
      <div className="border-b border-outline p-4">
        <h2 className="font-medium text-ink">{title}</h2>
        <p className="text-xs capitalize text-ink-muted">{kind}</p>
      </div>
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">{children}</div>
      {footer}
    </div>
  );
}

/** Small info card (e.g. selected agent summary). */
function InfoCard({ title, rows }: { title: React.ReactNode; rows: { label: string; value: React.ReactNode }[] }) {
  return (
    <div className="rounded-lg bg-stone p-3 text-xs">
      <div className="font-medium text-ink">{title}</div>
      <dl className="mt-2 grid gap-1 text-ink-muted">
        {rows.map((r) => (
          <div key={r.label}>
            <dt className="inline">{r.label}: </dt>
            <dd className="inline font-mono">{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export { NodeConfigPanel, InfoCard };

import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { StatWidget } from "../analytics/stat-widget";
import { QuotaConnectionEntry, type QuotaWindow } from "../analytics/quota-list";

export interface QuotaBoardConnection {
  id: string;
  name: string;
  provider: string;
  windows: QuotaWindow[];
}

export interface ProviderQuotaBoardProps {
  connections: QuotaBoardConnection[];
  providerLabel: (providerId: string) => string;
  renderLogo: (providerId: string) => React.ReactNode;
  /** When true, groups by provider with headings; otherwise one ungrouped list. */
  grouped?: boolean;
  busy?: boolean;
  onFetch: () => void;
}

/** "Quotas by connection": entries grouped by provider; empty state offers a fetch. */
function ProviderQuotaBoard({ connections, providerLabel, renderLogo, grouped = true, busy, onFetch }: ProviderQuotaBoardProps) {
  const entries = connections.filter((c) => c.windows.length > 0);
  const groups = new Map<string, QuotaBoardConnection[]>();
  for (const e of entries) {
    const key = grouped ? e.provider : "_all";
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const sorted = [...groups.entries()]
    .map(([provider, es]) => ({ provider, entries: [...es].sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => providerLabel(a.provider).localeCompare(providerLabel(b.provider)));
  return (
    <StatWidget
      title={grouped ? "Quotas by connection" : "Quotas"}
      meta={entries.length ? `${entries.length} connection${entries.length === 1 ? "" : "s"}` : busy ? "loading…" : "live"}
    >
      {entries.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
          <p className="text-[13px] text-ink-muted">No quota snapshots yet.</p>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onFetch}>
            {busy ? "Fetching…" : "Fetch from providers"}
          </Button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain pr-1">
          {sorted.map((g) => (
            <div key={g.provider} className="flex shrink-0 flex-col gap-3">
              {grouped ? <p className="text-[12px] font-semibold tracking-wide text-ink-muted uppercase">{providerLabel(g.provider)}</p> : null}
              {g.entries.map((e) => (
                <QuotaConnectionEntry key={e.id} name={e.name} logo={renderLogo(e.provider)} providerLabel={grouped ? undefined : providerLabel(e.provider)} windows={e.windows} />
              ))}
            </div>
          ))}
        </div>
      )}
    </StatWidget>
  );
}

export { ProviderQuotaBoard };

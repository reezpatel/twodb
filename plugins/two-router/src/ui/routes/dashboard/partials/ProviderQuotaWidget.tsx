import { ProviderLogo, ProviderQuotaBoard, type QuotaBoardConnection, type QuotaWindow } from "@twodb/blocks";
import { useSharedConnections } from "../../../lib/router-context.js";
import type { QuotaSnapshot } from "../../../lib/router-client.js";

/** Maps a snapshot row onto the blocks quota window shape. */
export const toQuotaWindow = (q: QuotaSnapshot): QuotaWindow => ({
  id: q.id,
  label: q.quotaType,
  unit: q.unit,
  used: q.quotaUsed,
  total: q.quotaTotal,
  resetAt: q.resetAt,
});

/** Quotas by connection — all connections grouped by provider, or just the scoped one. */
export function ProviderQuotaWidget({ scope }: { scope: string | null }) {
  const { quotas, connections, providers, busy, refreshAllQuotas } = useSharedConnections();
  const scoped = scope ? connections.filter((c) => c.name === scope) : connections;
  const boardConnections: QuotaBoardConnection[] = scoped.map((c) => ({
    id: c.id,
    name: c.name,
    provider: c.provider,
    windows: quotas.filter((q) => q.connectionId === c.id).map(toQuotaWindow),
  }));
  return (
    <ProviderQuotaBoard
      connections={boardConnections}
      grouped={!scope}
      providerLabel={(id) => providers.find((p) => p.id === id)?.label ?? id}
      renderLogo={(id) => <ProviderLogo provider={id} className="size-4 shrink-0" />}
      busy={busy}
      onFetch={() => void refreshAllQuotas()}
    />
  );
}

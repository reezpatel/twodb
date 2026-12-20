import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Text } from "../../ui/text/text";
import { syncAgo } from "../engage-format";
import { SyncBadge } from "../shell/sync-badge";
import type { EngageAccount } from "../engage-types";

export interface SyncHealthProps {
  account: EngageAccount;
  stats?: { mail: number; events: number; contacts: number; pending: number };
  onSyncNow?: () => void;
  onReconnect?: () => void;
  onPause?: () => void;
}

/** Per-account sync status and actions. */
export function SyncHealth({ account: a, stats, onSyncNow, onReconnect, onPause }: SyncHealthProps) {
  return (
    <section data-slot="sync-health" className="flex flex-col gap-3">
      <div className="flex items-center gap-2"><Text variant="heading" grow>Sync</Text><SyncBadge state={a.sync} size="md" /></div>
      {a.error ? <Alert tone="danger" icon action={{ label: "Reconnect", onClick: onReconnect }}>{a.error}</Alert> : null}
      <dl className="grid grid-cols-2 gap-3">
        {[["Last sync", syncAgo(a.lastSyncAt)], ["Messages", stats?.mail], ["Events", stats?.events], ["Contacts", stats?.contacts]].map(([k, v]) => (
          <div key={String(k)} className="rounded-[8px] border border-outline p-3"><Text variant="tiny">{k}</Text><Text variant="heading">{v ?? "—"}</Text></div>
        ))}
      </dl>
      {stats?.pending ? <Text variant="caption">{stats.pending} messages waiting to send.</Text> : null}
      <div className="flex gap-2"><Button variant="secondary" loading={a.sync === "syncing"} onClick={onSyncNow}>Sync now</Button><Button variant="ghost" onClick={onPause}>{a.sync === "paused" ? "Resume" : "Pause"}</Button></div>
    </section>
  );
}

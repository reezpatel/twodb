import type { Config, SyncState } from "./sync/types.js";

export interface BackgroundStatus {
  ok: boolean;
  error?: string;
  needsPermission?: boolean;
  pendingAuthorization?: { base: string; machine: string } | null;
  running?: boolean;
  config?: Config | null;
  state?: SyncState;
  autoSync?: boolean;
  lastBase?: string;
}

/** Every UI command runs in the MV3 worker; popup/options never own sync state. */
export async function send(message: Record<string, unknown>): Promise<BackgroundStatus> {
  return chrome.runtime.sendMessage(message) as Promise<BackgroundStatus>;
}

export function syncSummary(state: SyncState): string {
  const s = state.lastStats;
  if (!s) return "No sync has completed yet";
  return `${s.pulled.created + s.pulled.updated} received · ${s.pushed.created + s.pushed.updated} sent · ${s.conflicts} conflict${s.conflicts === 1 ? "" : "s"}`;
}

export function lastSync(state: SyncState): string {
  return state.lastSyncAt ? new Date(state.lastSyncAt).toLocaleString() : "Not synced yet";
}

export function downloadBackup(backup: { label: string; json: string; at: number }) {
  const url = URL.createObjectURL(new Blob([backup.json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `inkeep-bookmarks-${backup.label}-${backup.at}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function openConsole(base: string, path = "/inkeep") {
  await chrome.tabs.create({ url: new URL(path, `${base}/`).toString() });
}

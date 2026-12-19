import type { InkeepExtensionSyncDetails } from "@twodb/blocks";
import { lastSync, syncSummary, type BackgroundStatus } from "./browser.js";
import type { SyncState } from "./sync/types.js";

/** Compact elapsed time for the options header. Clock skew and invalid storage never leak into the UI. */
export function lastSyncRelative(lastSyncAt: SyncState["lastSyncAt"], now = Date.now()): string | undefined {
  if (!lastSyncAt || !Number.isFinite(lastSyncAt) || !Number.isFinite(now) || !Number.isFinite(new Date(lastSyncAt).getTime())) return undefined;
  const elapsed = Math.max(0, now - lastSyncAt);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function syncDetails(status: Pick<BackgroundStatus, "running" | "state">, now = Date.now()): InkeepExtensionSyncDetails {
  const state = status.state;
  return {
    status: state?.lastError ? "error" : status.running ? "syncing" : "ready",
    lastSyncLabel: state ? lastSync(state) : "Not synced yet",
    lastSyncRelative: state ? lastSyncRelative(state.lastSyncAt, now) : undefined,
    activityLabel: state ? syncSummary(state) : "No sync has completed yet",
    error: state?.lastError ?? undefined,
    revision: state?.lastRev ?? 0,
    trackedItems: Math.max(0, Object.keys(state?.snap ?? {}).length - 2),
  };
}

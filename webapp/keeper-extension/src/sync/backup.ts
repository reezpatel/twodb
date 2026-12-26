import { randomId } from "../util";
import type { KeeperState, SafetyBackup } from "../state";
import type { StateStore } from "../store";
import type { BrowserBookmarks } from "../platform/chrome";
import type { RootChoice } from "../api/keeper.generated";
import { snapshotRoots } from "./tree";

/** Deterministic bytes and a real SHA-256 digest make batch identity auditable and stable. */
export async function requestHash(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(stableJson(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().filter((key) => object[key] !== undefined).map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(",")}}`;
}

export async function makeBackup(bookmarks: BrowserBookmarks, roots: RootChoice[], reason: SafetyBackup["reason"], generation: string | null): Promise<SafetyBackup> {
  const snapshots = await snapshotRoots(bookmarks, roots);
  if (snapshots.length !== roots.filter((root) => root.enabled).length || snapshots.some((snapshot) => !snapshot.complete)) {
    throw new Error("keeper.backup_incomplete: No bookmark changes were made because a complete safety snapshot could not be read.");
  }
  const trees = await Promise.all(roots.filter((root) => root.enabled).map(async (root) => (await bookmarks.getSubTree(root.chrome_id))[0]));
  if (trees.some((tree) => !tree)) throw new Error("keeper.backup_incomplete: No bookmark changes were made because a safety snapshot is missing a root.");
  const body = { roots, trees };
  return { id: randomId("backup"), created_at: Date.now(), reason, generation, roots, trees, complete: true, checksum: await requestHash(body) };
}

export async function persistBackup(store: StateStore, backup: SafetyBackup): Promise<void> {
  await store.transaction((state) => {
    if (!state.backups.some((item) => item.id === backup.id)) state.backups.push(backup);
    state.backups.sort((left, right) => left.created_at - right.created_at);
    // Retain exactly the five latest complete snapshots; never a partial placeholder.
    state.backups = state.backups.filter((item) => item.complete).slice(-5);
    state.last_backup_at = backup.created_at;
  });
}

export function backupDocument(state: KeeperState, backup: SafetyBackup): string {
  return JSON.stringify({ format: "keeper.chrome-backup", version: 1, profile: state.profile?.id ?? null, installation_id: state.installation_id, backup }, null, 2);
}

export function downloadBackup(state: KeeperState, backup: SafetyBackup): { blob: Blob; filename: string } {
  const stamp = new Date(backup.created_at).toISOString().replace(/[:.]/g, "-");
  return { blob: new Blob([backupDocument(state, backup)], { type: "application/json" }), filename: `keeper-${backup.reason}-${stamp}.json` };
}

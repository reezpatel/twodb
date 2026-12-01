import { emptyState, type Config, type SyncState } from "./types.js";

export const getConfig = async () => ((await chrome.storage.local.get("config")).config as Config | undefined) ?? null;
export const setConfig = (c: Config | null) => (c ? chrome.storage.local.set({ config: c }) : chrome.storage.local.remove(["config", "state"]));
export const getState = async () => ({ ...emptyState(), ...(((await chrome.storage.local.get("state")).state as SyncState | undefined) ?? {}) });
export const setState = (s: SyncState) => chrome.storage.local.set({ state: s });
export const getAutoSync = async () => ((await chrome.storage.local.get("autoSync")).autoSync as boolean | undefined) ?? true;

/** Keep the last few pre-destructive tree exports; the full page can download them. */
export async function saveBackup(label: string, json: string) {
  const all = ((await chrome.storage.local.get("backups")).backups as { at: number; label: string; json: string }[] | undefined) ?? [];
  all.push({ at: Date.now(), label, json });
  await chrome.storage.local.set({ backups: all.slice(-5) });
}
export const getBackups = async () => ((await chrome.storage.local.get("backups")).backups as { at: number; label: string; json: string }[] | undefined) ?? [];

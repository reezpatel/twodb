import { emptyState, type Config, type SyncState } from "./sync/types.js";

const CONFIG_VERSION = 1;
export const getConfig = async (): Promise<Config | null> => {
  const value = (await chrome.storage.local.get("config")).config as (Config & { version?: number }) | undefined;
  return value && (value.version === undefined || value.version === CONFIG_VERSION) ? value : null;
};
export const setConfig = async (config: Config | null) => {
  if (!config) return chrome.storage.local.remove(["config", "state"]);
  await chrome.storage.local.set({ config: { ...config, version: CONFIG_VERSION } });
};
export interface PendingAuthorization {
  base: string;
  machine: string;
  code: string;
  codeVerifier: string;
}
/** Survives popup closure while the user approves the optional Console host permission. */
export const getPendingAuthorization = async (): Promise<PendingAuthorization | null> =>
  ((await chrome.storage.local.get("pendingAuthorization")).pendingAuthorization as PendingAuthorization | undefined) ?? null;
export const setPendingAuthorization = (authorization: PendingAuthorization | null) =>
  authorization ? chrome.storage.local.set({ pendingAuthorization: authorization }) : chrome.storage.local.remove("pendingAuthorization");
export const getState = async (): Promise<SyncState> => ({ ...emptyState(), ...(((await chrome.storage.local.get("state")).state as SyncState | undefined) ?? {}) });
export const setState = (state: SyncState) => chrome.storage.local.set({ state });
export const getAutoSync = async () => ((await chrome.storage.local.get("autoSync")).autoSync as boolean | undefined) ?? true;
export const setAutoSync = (value: boolean) => chrome.storage.local.set({ autoSync: value });
export const getLastBase = async () => String(((await chrome.storage.local.get("lastBase")).lastBase ?? ""));
export const setLastBase = (value: string) => chrome.storage.local.set({ lastBase: value });

export interface Backup { at: number; label: string; json: string }
export async function saveBackup(label: string, json: string) {
  const all = await getBackups();
  all.push({ at: Date.now(), label, json });
  await chrome.storage.local.set({ backups: all.slice(-5) });
}
export const getBackups = async (): Promise<Backup[]> => ((await chrome.storage.local.get("backups")).backups as Backup[] | undefined) ?? [];

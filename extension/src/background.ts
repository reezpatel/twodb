import { runSync } from "./sync/engine.js";
import { chromeStore } from "./sync/chrome-store.js";
import { remoteApi, ApiError, validateConnection } from "./api/client.js";
import { getAutoSync, getConfig, getLastBase, getState, saveBackup, setAutoSync, setConfig, setLastBase, setState } from "./storage.js";
import { emptyState, type Config, type SyncState } from "./sync/types.js";
import { exchangeCode, hasConsolePermission } from "./auth/console.js";
import { machineName } from "./machine.js";

let running: Promise<void> | null = null;
let rerun = false;
let suppress = 0;

async function setBadge(text: string) {
  await chrome.action.setBadgeText({ text });
  if (text) await chrome.action.setBadgeBackgroundColor({ color: "#b42318" });
}

async function syncNow() {
  const cfg = await getConfig();
  if (!cfg) return;
  let state = await getState();
  suppress++;
  try {
    const result = await runSync({ local: chromeStore, remote: remoteApi(cfg), workspaceId: cfg.workspaceId, machine: cfg.machine, backup: saveBackup, persist: async (next) => { state = next; await setState(next); } }, state);
    await setState(result.state);
    await setBadge("");
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    await setState({ ...(await getState()), lastError: error.message } satisfies SyncState);
    await setBadge(error instanceof ApiError && error.requiresReconnect ? "!" : "ERR");
  } finally {
    // Wait for events caused by this sync before listening again. MV3 suspension cancels
    // the old timer, so a generation token prevents it from disabling new-run suppression.
    const generation = suppress;
    setTimeout(() => { if (suppress === generation) suppress = Math.max(0, suppress - 1); }, 1500);
  }
}

/** Single-flight, with at most one follow-up when a browser event arrives mid-run. */
export function requestSync(): Promise<void> {
  if (running) { rerun = true; return running; }
  running = (async () => { do { rerun = false; await syncNow(); } while (rerun); })().finally(() => { running = null; });
  return running;
}

let debounce: ReturnType<typeof setTimeout> | undefined;
function onLocalChange() {
  if (suppress > 0 || running) return;
  clearTimeout(debounce);
  debounce = setTimeout(async () => { if (await getAutoSync()) void requestSync(); }, 4000);
}

/** Exported for fake-Chrome lifecycle tests and used once by the real worker. */
export function registerLifecycle() {
  for (const event of ["onCreated", "onRemoved", "onChanged", "onMoved"] as const) chrome.bookmarks[event].addListener(onLocalChange);
  chrome.runtime.onStartup.addListener(() => void requestSync());
  chrome.runtime.onInstalled.addListener(() => {
    void chrome.alarms.create("inkeep-poll", { periodInMinutes: 1 });
    void requestSync();
  });
  chrome.alarms.create("inkeep-poll", { periodInMinutes: 1 });
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === "inkeep-poll" && (await getAutoSync()) && (await getConfig())) await requestSync();
  });
  chrome.runtime.onMessage.addListener((message: any, sender, send) => {
    if (sender.id !== chrome.runtime.id || (sender.url && !sender.url.startsWith(`chrome-extension://${chrome.runtime.id}/`))) { send({ ok: false, error: "Extension page required" }); return false; }
    void handleMessage(message).then(send, (cause) => send({ ok: false, error: cause instanceof Error ? cause.message : String(cause) }));
    return true;
  });
}

export async function handleMessage(message: { type: string; base?: string; value?: boolean; workspaceId?: string; apiKey?: string; workspaceName?: string; authorization?: { base?: string; machine?: string; code?: string; codeVerifier?: string } }) {
  if (message.type === "finishSignIn") {
    const authorization = message.authorization;
    if (!authorization?.base || !authorization.machine || !authorization.code || !authorization.codeVerifier) throw new Error("Console authorization result is required");
    const base = authorization.base;
    // The extension page cannot request this before launchWebAuthFlow without losing
    // its gesture. Ask for it in a separate click only after Console has authorized.
    if (!(await hasConsolePermission(base))) return { ok: false, error: "permission_required", needsPermission: true };
    const config: Config = { base, machine: authorization.machine, ...(await exchangeCode(base, authorization.code, authorization.codeVerifier)) };
    await validateConnection(config);
    await setConfig(config);
    await setState(emptyState());
    await setLastBase(config.base);
    await requestSync();
    return { ok: true, state: await getState() };
  }
  if (message.type === "connectManual") {
    if (!message.base || !message.apiKey || !message.workspaceId) throw new Error("Console URL, workspace ID and API key are required");
    const config: Config = { base: message.base, apiKey: message.apiKey.trim(), workspaceId: message.workspaceId.trim(), workspaceName: message.workspaceName?.trim() || message.workspaceId.trim(), userName: "API key", machine: machineName() };
    await validateConnection(config);
    await setConfig(config);
    await setState(emptyState());
    await setLastBase(config.base);
    await requestSync();
    return { ok: true, state: await getState() };
  }
  if (message.type === "signOut") { await setConfig(null); await setBadge(""); return { ok: true }; }
  if (message.type === "syncNow") { await requestSync(); return { ok: true, state: await getState() }; }
  if (message.type === "autoSync") { await setAutoSync(!!message.value); return { ok: true }; }
  if (message.type === "status") return { ok: true, running: !!running, config: await getConfig(), state: await getState(), autoSync: await getAutoSync(), lastBase: await getLastBase() };
  return { ok: false, error: "Unknown extension command" };
}

registerLifecycle();

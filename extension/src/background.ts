import { runSync } from "./sync/engine.js";
import { chromeStore } from "./sync/chrome-store.js";
import { getAutoSync, getConfig, getLastBase, getPendingAuthorization, getState, saveBackup, setAutoSync, setConfig, setLastBase, setPendingAuthorization, setState } from "./storage.js";
import { emptyState, type Config, type SyncState } from "./sync/types.js";
import { exchangeCode, hasConsolePermission, launchSignIn, type ConsoleAuthorization, type PreparedSignIn } from "./auth/console.js";
import { getApiKeyWorkspace, remoteApi, ApiError, validateConnection } from "./api/client.js";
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
    void handleMessage(message).then((result) => Promise.resolve(send(result)).catch(() => undefined), (cause) => Promise.resolve(send({ ok: false, error: cause instanceof Error ? cause.message : String(cause) })).catch(() => undefined));
    return true;
  });
}

export async function handleMessage(message: { type: string; base?: string; value?: boolean; apiKey?: string; prepared?: PreparedSignIn }) {
  const finishSignIn = async (authorization: ConsoleAuthorization) => {
    const base = authorization.base;
    if (!(await hasConsolePermission(base))) return { ok: false, error: "permission_required", needsPermission: true };
    const config: Config = { base, machine: authorization.machine, ...(await exchangeCode(base, authorization.code, authorization.codeVerifier)) };
    await validateConnection(config);
    await setConfig(config);
    await setState(emptyState());
    await setLastBase(config.base);
    await setPendingAuthorization(null);
    await requestSync();
    return { ok: true, state: await getState() };
  };
  if (message.type === "signIn") {
    if (await getPendingAuthorization()) return { ok: false, needsPermission: true, error: "permission_required" };
    if (!message.prepared?.base || !message.prepared.machine || !message.prepared.challenge || !message.prepared.codeVerifier || !message.prepared.redirectUri) throw new Error("Prepared Console sign-in is required");
    // Do not await before this call: Chrome propagates the page's trusted gesture to
    // its synchronous runtime message. After launch, the worker owns the whole flow.
    const authorization = await launchSignIn(message.prepared);
    // Persist before the first permission/network await so MV3 suspension or a closed
    // popup cannot lose the single-use grant after the user has approved it.
    await setPendingAuthorization(authorization);
    return finishSignIn(authorization);
  }
  if (message.type === "finishConsoleSignIn") {
    const authorization = await getPendingAuthorization();
    if (!authorization) throw new Error("No Console sign-in is waiting for access. Start sign-in again.");
    return finishSignIn(authorization);
  }
  if (message.type === "cancelPendingSignIn") { await setPendingAuthorization(null); return { ok: true }; }
  if (message.type === "connectManual") {
    if (!message.base || !message.apiKey) throw new Error("Console URL and API key are required");
    const base = message.base;
    const apiKey = message.apiKey.trim();
    // A key identifies exactly one workspace on Console. Never trust a caller-provided
    // workspace ID: subsequent sync must use the key's actual, immutable scope.
    const workspace = await getApiKeyWorkspace(base, apiKey);
    const config: Config = { base, apiKey, workspaceId: workspace.id, workspaceName: workspace.name, userName: "API key", machine: machineName() };
    await validateConnection(config);
    await setConfig(config);
    await setState(emptyState());
    await setLastBase(config.base);
    await requestSync();
    return { ok: true, state: await getState() };
  }
  if (message.type === "signOut") { await setConfig(null); await setPendingAuthorization(null); await setBadge(""); return { ok: true }; }
  if (message.type === "syncNow") { await requestSync(); return { ok: true, state: await getState() }; }
  if (message.type === "autoSync") { await setAutoSync(!!message.value); return { ok: true }; }
  if (message.type === "status") {
    const pending = await getPendingAuthorization();
    return { ok: true, running: !!running, config: await getConfig(), state: await getState(), autoSync: await getAutoSync(), lastBase: await getLastBase(), pendingAuthorization: pending ? { base: pending.base, machine: pending.machine } : null };
  }
  return { ok: false, error: "Unknown extension command" };
}

registerLifecycle();

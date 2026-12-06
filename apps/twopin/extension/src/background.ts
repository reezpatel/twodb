import { runSync } from "./engine.js";
import { chromeStore } from "./chrome-store.js";
import { remoteApi, ApiError } from "./api.js";
import { signIn } from "./auth.js";
import { getAutoSync, getConfig, getState, saveBackup, setConfig, setState } from "./storage.js";
import type { SyncState } from "./types.js";

let running: Promise<void> | null = null;
let rerun = false;
let suppress = 0; // bookmark events fired by our own writes

function machineName(): string {
  const ua = navigator.userAgent;
  const os = /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : /CrOS/.test(ua) ? "ChromeOS" : "Device";
  return `${os}-${Math.random().toString(36).slice(2, 6)}`;
}

async function syncNow(): Promise<void> {
  const cfg = await getConfig();
  if (!cfg) return;
  let state = await getState();
  suppress++;
  try {
    const res = await runSync(
      {
        local: chromeStore,
        remote: remoteApi(cfg),
        workspaceId: cfg.workspaceId,
        machine: cfg.machine,
        backup: saveBackup,
        persist: async (s) => {
          state = s;
          await setState(s);
        },
      },
      state,
    );
    await setState(res.state);
    await setBadge("");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const cur = await getState();
    await setState({ ...cur, lastError: msg } satisfies SyncState);
    await setBadge(err instanceof ApiError && err.status === 401 ? "!" : "ERR");
  } finally {
    // Let chrome deliver the events our own writes generated before we start listening again.
    setTimeout(() => {
      suppress--;
    }, 1500);
  }
}

async function setBadge(text: string) {
  await chrome.action.setBadgeText({ text });
  if (text) await chrome.action.setBadgeBackgroundColor({ color: "#dc2626" });
}

/** Single-flight; a request arriving mid-run schedules exactly one more run. */
export function requestSync(): Promise<void> {
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    do {
      rerun = false;
      await syncNow();
    } while (rerun);
  })().finally(() => {
    running = null;
  });
  return running;
}

let debounce: ReturnType<typeof setTimeout> | undefined;
function onLocalChange() {
  if (suppress > 0 || running) return;
  clearTimeout(debounce);
  debounce = setTimeout(async () => {
    if (await getAutoSync()) void requestSync();
  }, 4000);
}
for (const ev of ["onCreated", "onRemoved", "onChanged", "onMoved"] as const) chrome.bookmarks[ev].addListener(onLocalChange);

chrome.alarms.create("poll", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === "poll" && (await getAutoSync()) && (await getConfig())) void requestSync();
});
chrome.runtime.onStartup.addListener(() => void requestSync());
chrome.runtime.onInstalled.addListener(() => void chrome.alarms.create("poll", { periodInMinutes: 1 }));

chrome.runtime.onMessage.addListener((msg: { type: string; base?: string; value?: boolean }, _s, send) => {
  (async () => {
    if (msg.type === "signIn") {
      const cfg = await signIn(msg.base!, machineName());
      await setConfig(cfg);
      await setState((await import("./types.js")).emptyState());
      void requestSync();
      return { ok: true };
    }
    if (msg.type === "signOut") {
      await setConfig(null);
      await setBadge("");
      return { ok: true };
    }
    if (msg.type === "syncNow") {
      await requestSync();
      return { ok: true };
    }
    if (msg.type === "autoSync") {
      await chrome.storage.local.set({ autoSync: !!msg.value });
      return { ok: true };
    }
    if (msg.type === "status") return { running: !!running };
    return { ok: false };
  })().then(send, (e) => send({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return true;
});

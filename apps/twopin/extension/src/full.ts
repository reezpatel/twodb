import { getBackups, getConfig, getState, getAutoSync } from "./storage.js";
import { $, css, esc, send, statsLine, statusLine, ago } from "./ui-common.js";
import { deletedApi, type DeletedBookmark, type DeletedFolder } from "./api.js";
import type { Config } from "./types.js";

document.head.insertAdjacentHTML(
  "beforeend",
  `<style>${css}
#app{max-width:900px;margin:0 auto;padding:24px;display:flex;flex-direction:column;gap:16px}
.card{border:1px solid var(--line);border-radius:12px;padding:16px;background:var(--card)}
nav{display:flex;gap:8px}nav button.on{background:var(--fg);color:var(--bg)}
table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
td.u{max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}h2{margin:0 0 8px;font-size:16px}</style>`,
);

type Tab = "status" | "deleted" | "settings";
let tab: Tab = (location.hash.slice(1) as Tab) || "status";
let selected = new Set<string>();

async function render() {
  const [cfg, st, auto] = await Promise.all([getConfig(), getState(), getAutoSync()]);
  const s = statusLine(cfg, st);
  const app = $("#app");
  if (!cfg) {
    app.innerHTML = `<h1>TwoPin bookmark sync</h1><div class="card"><h2>Sign in</h2><p class="mut">Connects to your TwoDB control panel (same SSO as the TwoDB CLI) and syncs your browser bookmarks with TwoPin.</p>
      <div class="row"><input id="base" type="url" placeholder="https://your-twodb.example.com" value="${esc(String((await chrome.storage.local.get("lastBase")).lastBase ?? ""))}"><button class="p" id="signin">Sign in</button></div><div id="msg" class="err"></div>
      <p class="mut">On first sync, all current browser bookmarks are backed up and moved into one folder, then merged with TwoPin. Nothing is deleted.</p></div>`;
    $("#signin").onclick = async () => {
      const base = ($("#base") as HTMLInputElement).value.trim();
      await chrome.storage.local.set({ lastBase: base });
      $("#msg").textContent = "";
      const r = await send({ type: "signIn", base });
      if (!r.ok) $("#msg").textContent = r.error ?? "failed";
      else await render();
    };
    return;
  }
  app.innerHTML = `<div class="row"><h1 style="flex:1;margin:0">TwoPin</h1><span class="mut">${esc(cfg.userName)} · ${esc(cfg.workspaceName)}</span></div>
    <nav>${(["status", "deleted", "settings"] as Tab[]).map((t) => `<button data-t="${t}" class="${t === tab ? "on" : ""}">${t[0].toUpperCase() + t.slice(1)}</button>`).join("")}</nav><div id="body"></div>`;
  app.querySelectorAll<HTMLButtonElement>("nav button").forEach(
    (b) =>
      (b.onclick = () => {
        tab = b.dataset.t as Tab;
        location.hash = tab;
        selected.clear();
        void render();
      }),
  );
  if (tab === "status") renderStatus(cfg, st, s, auto);
  else if (tab === "deleted") await renderDeleted(cfg);
  else await renderSettings(cfg, auto);
}

function renderStatus(cfg: Config, st: Awaited<ReturnType<typeof getState>>, s: ReturnType<typeof statusLine>, auto: boolean) {
  $("#body").innerHTML = `<div class="card"><h2>Sync</h2><div class="${s.cls}">${esc(s.text)}</div><div class="mut">${esc(statsLine(st))}</div>
    <p class="mut">This machine: <b>${esc(cfg.machine)}</b> · ${Object.keys(st.snap).length - 2} items tracked in local snapshot · server revision ${st.lastRev}</p>
    <div class="row"><button class="p" id="sync">Sync now</button><label class="row"><input type="checkbox" id="auto" ${auto ? "checked" : ""}> Sync automatically</label></div></div>
    ${st.lastStats?.errors.length ? `<div class="card"><h2 class="err">Last run had errors</h2>${st.lastStats.errors.map((e) => `<div>${esc(e)}</div>`).join("")}</div>` : ""}`;
  $("#sync").onclick = async () => {
    ($("#sync") as HTMLButtonElement).disabled = true;
    $("#sync").textContent = "Syncing…";
    await send({ type: "syncNow" });
    await render();
  };
  $("#auto").onchange = (e) => void send({ type: "autoSync", value: (e.target as HTMLInputElement).checked });
}

async function renderDeleted(cfg: Config) {
  $("#body").innerHTML = `<div class="card mut">Loading…</div>`;
  let data: Awaited<ReturnType<typeof deletedApi.list>>;
  try {
    data = await deletedApi.list(cfg);
  } catch (e) {
    $("#body").innerHTML = `<div class="card err">${esc((e as Error).message)}</div>`;
    return;
  }
  const rows: { key: string; kind: "b" | "f"; label: string; url: string; when: string }[] = [
    ...data.folders.map((f: DeletedFolder) => ({ key: "f:" + f.id, kind: "f" as const, label: "📁 " + f.name, url: "", when: "" })),
    ...data.bookmarks
      .filter((b: DeletedBookmark) => b.folderId === data.deletedId || data.folders.some((f) => f.id === b.folderId))
      .map((b) => ({ key: "b:" + b.id, kind: "b" as const, label: b.title || b.url, url: b.url, when: ago(Date.parse(b.createdAt)) })),
  ];
  const ids = (kind: "b" | "f") => [...selected].filter((k) => k.startsWith(kind + ":")).map((k) => k.slice(2));
  $("#body").innerHTML =
    `<div class="card"><h2>Deleted (${rows.length})</h2><p class="mut">Bookmarks deleted on any machine land here and are removed from all browsers. This folder is never synced back. Restore to put an item back (it reappears on every machine), or delete permanently.</p>
    <div class="row"><button id="restore" ${selected.size ? "" : "disabled"}>Restore selected</button><button id="purge" ${selected.size ? "" : "disabled"}>Delete selected forever</button><span style="flex:1"></span><button id="empty" ${rows.length ? "" : "disabled"}>Empty Deleted…</button></div>
    <table><thead><tr><th><input type="checkbox" id="all"></th><th>Title</th><th>URL</th><th>Created</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><input type="checkbox" data-k="${esc(r.key)}" ${selected.has(r.key) ? "checked" : ""}></td><td>${esc(r.label)}</td><td class="u">${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noreferrer">${esc(r.url)}</a>` : ""}</td><td class="mut">${r.when}</td></tr>`).join("") || `<tr><td colspan="4" class="mut">Nothing here.</td></tr>`}</tbody></table><div id="msg" class="err"></div></div>`;
  document.querySelectorAll<HTMLInputElement>("input[data-k]").forEach(
    (c) =>
      (c.onchange = () => {
        c.checked ? selected.add(c.dataset.k!) : selected.delete(c.dataset.k!);
        void renderDeleted(cfg);
      }),
  );
  $("#all").onchange = (e) => {
    selected = (e.target as HTMLInputElement).checked ? new Set(rows.map((r) => r.key)) : new Set();
    void renderDeleted(cfg);
  };
  const act = (fn: () => Promise<unknown>) => async () => {
    try {
      await fn();
      selected.clear();
      await renderDeleted(cfg);
      void send({ type: "syncNow" });
    } catch (e) {
      $("#msg").textContent = (e as Error).message;
    }
  };
  $("#restore").onclick = act(() => deletedApi.restore(cfg, { bookmarkIds: ids("b"), folderIds: ids("f") }));
  $("#purge").onclick = act(async () => {
    if (confirm(`Permanently delete ${selected.size} item(s)?`)) await deletedApi.purge(cfg, { bookmarkIds: ids("b"), folderIds: ids("f") });
  });
  $("#empty").onclick = act(async () => {
    if (confirm("Permanently delete EVERYTHING in Deleted? This can't be undone.")) await deletedApi.purge(cfg);
  });
}

async function renderSettings(cfg: Config, _auto: boolean) {
  const backups = await getBackups();
  $("#body").innerHTML =
    `<div class="card"><h2>Account</h2><div>${esc(cfg.base)}</div><div class="mut">${esc(cfg.userName)} · ${esc(cfg.workspaceName)} · ${esc(cfg.machine)}</div><p><button id="out">Sign out (stops syncing; bookmarks stay)</button></p></div>
    <div class="card"><h2>Safety backups</h2><p class="mut">A JSON export of this browser's bookmarks is saved before the first sync and before large remote deletions (last 5 kept).</p>
    ${backups.map((b, i) => `<div class="row"><span>${esc(b.label)} · ${new Date(b.at).toLocaleString()}</span><button data-i="${i}">Download</button></div>`).join("") || `<div class="mut">None yet.</div>`}</div>`;
  $("#out").onclick = async () => {
    if (confirm("Sign out?")) {
      await send({ type: "signOut" });
      await render();
    }
  };
  document.querySelectorAll<HTMLButtonElement>("button[data-i]").forEach(
    (b) =>
      (b.onclick = () => {
        const x = backups[+b.dataset.i!];
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([x.json], { type: "application/json" }));
        a.download = `bookmarks-${x.label}-${x.at}.json`;
        a.click();
      }),
  );
}

chrome.storage.onChanged.addListener(() => {
  if (tab !== "deleted") void render();
});
void render();

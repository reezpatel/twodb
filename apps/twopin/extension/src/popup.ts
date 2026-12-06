import { getConfig, getState, getAutoSync } from "./storage.js";
import { $, css, esc, send, statsLine, statusLine } from "./ui-common.js";
import { call } from "./api.js";
import type { Config } from "./types.js";

document.head.insertAdjacentHTML(
  "beforeend",
  `<style>${css}body{width:320px}#app{padding:14px;display:flex;flex-direction:column;gap:10px}h1{font-size:15px;margin:0}.sm{font-size:12px}</style>`,
);

async function render() {
  const [cfg, st, auto] = await Promise.all([getConfig(), getState(), getAutoSync()]);
  const s = statusLine(cfg, st);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $("#app").innerHTML = `
    <div class="row"><h1 style="flex:1">TwoPin</h1><button id="full">Open full view</button></div>
    ${cfg ? `<div class="sm mut">${esc(cfg.userName)} · ${esc(cfg.workspaceName)} · ${esc(cfg.machine)}</div>` : ""}
    <div class="${s.cls}">${esc(s.text)}</div>
    <div class="sm mut">${esc(statsLine(st))}</div>
    ${
      cfg
        ? `
      <div class="row"><button class="p" id="sync" style="flex:1">Sync now</button></div>
      <label class="row sm"><input type="checkbox" id="auto" ${auto ? "checked" : ""}> Sync automatically</label>
      <hr style="width:100%;border:0;border-top:1px solid var(--line)">
      <div class="sm mut">Save this page to TwoPin Unfiled</div>
      <div class="sm" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(tab?.title ?? "")}</div>
      <button id="save" ${tab?.url?.startsWith("http") ? "" : "disabled"}>Save page</button><div id="msg" class="sm"></div>`
        : `<input id="base" type="url" placeholder="https://your-twodb.example.com" value="${esc(String((await chrome.storage.local.get("lastBase")).lastBase ?? ""))}"><button class="p" id="signin">Sign in with TwoDB</button><div id="msg" class="sm err"></div>`
    }`;
  $("#full").onclick = () => void chrome.tabs.create({ url: chrome.runtime.getURL("full.html") });
  if (!cfg) {
    $("#signin").onclick = async () => {
      const base = ($("#base") as HTMLInputElement).value.trim();
      if (!/^https?:\/\//.test(base)) return void ($("#msg").textContent = "Enter the full URL");
      await chrome.storage.local.set({ lastBase: base });
      $("#msg").textContent = "Waiting for sign-in…";
      const r = await send({ type: "signIn", base });
      if (!r.ok) $("#msg").textContent = r.error ?? "failed";
      else await render();
    };
    return;
  }
  $("#sync").onclick = async () => {
    ($("#sync") as HTMLButtonElement).disabled = true;
    $("#sync").textContent = "Syncing…";
    await send({ type: "syncNow" });
    await render();
  };
  $("#auto").onchange = (e) => void send({ type: "autoSync", value: (e.target as HTMLInputElement).checked });
  const save = document.getElementById("save");
  if (save)
    save.onclick = async () => {
      try {
        // Goes in as a normal bookmark on the server; the next sync pulls it into the browser bar's "Other Bookmarks".
        await call<unknown>(cfg as Config, "/bookmarks", { method: "POST", body: JSON.stringify({ url: tab!.url, title: tab!.title }) });
        $("#msg").className = "sm ok";
        $("#msg").textContent = "Saved ✓";
        void send({ type: "syncNow" });
      } catch (e) {
        $("#msg").className = "sm err";
        $("#msg").textContent = (e as Error).message;
      }
    };
}
void render();

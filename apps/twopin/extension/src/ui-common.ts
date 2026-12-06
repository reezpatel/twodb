import type { Config, SyncState } from "./types.js";

export const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
export const send = <T = { ok: boolean; error?: string }>(msg: Record<string, unknown>) => chrome.runtime.sendMessage(msg) as Promise<T>;
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function ago(ts: number | null): string {
  if (!ts) return "never";
  const s = Math.round((Date.now() - ts) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}

export function statusLine(cfg: Config | null, st: SyncState): { text: string; cls: "ok" | "err" | "idle" } {
  if (!cfg) return { text: "Not signed in", cls: "idle" };
  if (st.lastError) return { text: `Error: ${st.lastError}`, cls: "err" };
  if (st.phase !== "ready") return { text: "First sync in progress…", cls: "idle" };
  return { text: `Synced ${ago(st.lastSyncAt)}`, cls: "ok" };
}

export function statsLine(st: SyncState): string {
  const s = st.lastStats;
  if (!s) return "";
  const p = s.pulled,
    u = s.pushed;
  return `↓ ${p.created} new · ${p.updated} changed · ${p.removed} removed    ↑ ${u.created} new · ${u.updated} changed · ${u.removed} deleted${s.conflicts ? `    ${s.conflicts} conflict(s) resolved` : ""}`;
}

export const css = `
:root{color-scheme:light dark;--bg:#fff;--fg:#18181b;--mut:#71717a;--line:#e4e4e7;--acc:#e60023;--card:#fafafa}
@media(prefers-color-scheme:dark){:root{--bg:#18181b;--fg:#fafafa;--mut:#a1a1aa;--line:#3f3f46;--card:#27272a}}
*{box-sizing:border-box}body{margin:0;font:14px system-ui,sans-serif;background:var(--bg);color:var(--fg)}
button{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer}
button.p{background:var(--acc);border-color:var(--acc);color:#fff}button:disabled{opacity:.5;cursor:default}
input[type=text],input[type=url]{font:inherit;padding:6px 10px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--fg);width:100%}
.mut{color:var(--mut)}.ok{color:#16a34a}.err{color:#dc2626}.row{display:flex;gap:8px;align-items:center}
`;

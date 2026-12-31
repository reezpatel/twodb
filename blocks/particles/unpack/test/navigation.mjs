import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const origin = process.env.BLOCKS_DOCS_URL ?? "http://127.0.0.1:5174";
const profile = await mkdtemp(join(tmpdir(), "unpack-navigation-"));
const chrome = spawn(process.env.CHROMIUM ?? "chromium", ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let socket;
try {
  const address = await new Promise((resolve, reject) => {
    let log = ""; const timeout = setTimeout(() => reject(new Error(log)), 15_000);
    chrome.stderr.on("data", (chunk) => { log += chunk; const found = log.match(/DevTools listening on (ws:\/\/\S+)/); if (found) { clearTimeout(timeout); resolve(found[1]); } });
    chrome.once("error", reject);
  });
  socket = new WebSocket(address);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0; const pending = new Map();
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(m.error) : p.resolve(m.result); } };
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); socket.send(JSON.stringify({ id: n, method, params, ...(sessionId && { sessionId }) })); });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  const evaluate = async (expression) => { const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  const wait = async (expression) => { for (let n = 0; n < 120; n++) { if (await evaluate(`Boolean(${expression})`)) return; await new Promise((r) => setTimeout(r, 75)); } throw new Error(`Timed out: ${expression}\n${await evaluate("document.body.innerText.slice(0,1800)")}`); };
  const click = async (selector) => {
    const point = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}), r = e.getBoundingClientRect(); e.scrollIntoView({ block: "center" }); const next = e.getBoundingClientRect(); return { x: next.x + next.width / 2, y: next.y + next.height / 2, oldY: r.y, viewport: innerHeight }; })()`);
    const { x, y } = point;
    await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sessionId);
    await call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sessionId);
  };
  const visit = async (path, width = 390, quiet = false) => {
    if (!quiet) await evaluate(`window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 1, clientY: 1 }))`);
    await call("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 }, sessionId);
    await call("Page.navigate", { url: `${origin}/particle.html?id=unpack#${path}` }, sessionId);
    await wait(`location.hash === ${JSON.stringify(`#${path}`)} && document.querySelector('[data-slot="bottom-bar"], [data-slot="sidebar"]') && document.querySelector('[aria-label="Unpack menu"]')`);
    await new Promise((r) => setTimeout(r, 250));
  };
  const menu = async (label) => { await click('[aria-label="Unpack menu"]'); await wait(`document.querySelector('[role="menu"]')`); await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e => e.textContent.includes(${JSON.stringify(label)})).click()`); };

  await visit("/unpack");
  assert.equal(await evaluate(`[...document.querySelectorAll('[data-slot="bottom-bar"] button')].map(b => b.getAttribute('aria-label')).join(',')`), "Home,Items,Scan,Places,Labels");
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="sidebar"]')`), false);
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Show menu"]')`), false);
  const positions = await evaluate(`(() => { const f = document.querySelector('[data-slot="fab"]').getBoundingClientRect(), b = document.querySelector('[data-slot="bottom-bar"]').getBoundingClientRect(); return { fabBottom: f.bottom, barTop: b.top }; })()`);
  assert.ok(positions.fabBottom <= positions.barTop, JSON.stringify(positions));

  await click('[aria-label="Unpack menu"]'); await wait(`document.querySelector('[role="menu"]')`);
  const entries = await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e => e.textContent.trim())`);
  assert.deepEqual(entries.slice(0, 3), ["Activity", "Import & export", "Sync"]);
  assert.equal(entries.some((label) => /archiv/i.test(label)), false);
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e => e.textContent.includes('Activity')).click()`);
  await wait(`location.hash === '#/unpack/activity'`);
  await visit("/unpack"); await menu("Import & export"); await wait(`location.hash === '#/unpack/settings'`);
  await visit("/unpack"); await menu("Sync"); await wait(`document.body.innerText.includes('Inventory synced')`);
  await wait(`!document.querySelector('[role="menu"]')`);
  await visit("/unpack"); await click('[data-slot="bottom-bar"] [aria-label="Scan"]'); await wait(`location.hash.includes('dialog=scan') && document.body.innerText.includes('Scan inventory')`);
  await visit("/unpack"); await click('[data-slot="bottom-bar"] [aria-label="Places"]'); await wait(`location.hash === '#/unpack/places'`);
  await visit("/unpack"); await click('[data-slot="bottom-bar"] [aria-label="Labels"]'); await wait(`location.hash === '#/unpack/labels'`);
  await visit("/unpack"); await click('[data-slot="fab"]'); await wait(`location.hash === '#/unpack/items/new'`);

  await visit("/unpack", 1440);
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="bottom-bar"]')`), false);
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="sidebar"]')`), true);
  assert.equal(await evaluate(`[...document.querySelectorAll('[data-slot="sidebar"] button')].some(b => b.textContent.includes('Add item'))`), false);
  assert.equal(await evaluate(`document.querySelector('[data-slot="business-sidebar-header"]')?.textContent.trim()`), "Unpack");
  assert.equal(await evaluate(`document.querySelector('[data-slot="business-sidebar-header"] svg, [data-slot="business-sidebar-header"] img') !== null`), false);
  console.log("Unpack navigation: mobile bottom bar, header destinations, Sync, scanner, FAB and desktop sidebar verified.");
} finally {
  socket?.close(); chrome.kill(); await new Promise((r) => setTimeout(r, 100)); await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}


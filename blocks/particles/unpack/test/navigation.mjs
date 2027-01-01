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
    await wait(`location.hash === ${JSON.stringify(`#${path}`)} && document.querySelector('[data-slot="mobile-bottom-nav"], [data-slot="sidebar"]') && document.querySelector('[aria-label="Unpack menu"]')`);
    await new Promise((r) => setTimeout(r, 250));
  };
  const menu = async (label) => { await click('[aria-label="Unpack menu"]'); await wait(`document.querySelector('[role="menu"]')`); await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e => e.textContent.includes(${JSON.stringify(label)})).click()`); };

  await visit("/unpack");
  assert.equal(await evaluate(`[...document.querySelectorAll('[data-slot="mobile-bottom-nav"] button')].map(b => b.getAttribute('aria-label')).join(',')`), "Home,Items,Scan,Places,Labels");
  assert.equal(await evaluate(`document.querySelector('[data-slot="mobile-bottom-nav"] [data-active="true"]')?.getAttribute('aria-label')`), "Home");
  assert.equal(await evaluate(`document.querySelector('[data-slot="app-shell-header"] img')?.complete && document.querySelector('[data-slot="app-shell-header"] img')?.naturalWidth > 0`), true);
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="sidebar"]')`), false);
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Show menu"]')`), false);
  const positions = await evaluate(`(() => { const f = document.querySelector('[data-slot="fab"]').getBoundingClientRect(), b = document.querySelector('[data-slot="mobile-bottom-nav"]').getBoundingClientRect(); return { fabBottom: f.bottom, barTop: b.top }; })()`);
  assert.ok(positions.fabBottom <= positions.barTop, JSON.stringify(positions));
  const fabScroll = await evaluate(`(() => { const scroller = document.querySelector('[data-slot="unpack-scroll"]'), f = document.querySelector('[data-slot="fab"]'); const before = f.getBoundingClientRect().top; scroller.scrollTop = 300; const after = f.getBoundingClientRect().top; return { scrolled: scroller.scrollTop, before, after }; })()`);
  assert.ok(fabScroll.scrolled > 0, JSON.stringify(fabScroll));
  assert.equal(fabScroll.after, fabScroll.before, JSON.stringify(fabScroll));

  await click('[aria-label="Unpack menu"]'); await wait(`document.querySelector('[role="menu"]')`);
  const entries = await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e => e.textContent.trim())`);
  assert.deepEqual(entries.slice(0, 3), ["Activity", "Import & export", "Sync"]);
  assert.equal(entries.some((label) => /archiv/i.test(label)), false);
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e => e.textContent.includes('Activity')).click()`);
  await wait(`location.hash === '#/unpack/activity'`);
  await visit("/unpack"); await menu("Import & export"); await wait(`location.hash === '#/unpack/settings'`);
  await visit("/unpack"); await menu("Sync"); await wait(`document.body.innerText.includes('Inventory synced')`);
  await wait(`!document.querySelector('[role="menu"]')`);
  await visit("/unpack"); await click('[data-slot="mobile-bottom-nav"] [aria-label="Scan"]'); await wait(`location.hash.includes('dialog=scan') && document.body.innerText.includes('Scan inventory')`);
  assert.equal(await evaluate(`document.querySelector('[data-slot="mobile-bottom-nav"] [data-active="true"]')?.getAttribute('aria-label')`), "Home");
  await visit("/unpack"); await click('[data-slot="mobile-bottom-nav"] [aria-label="Places"]'); await wait(`location.hash === '#/unpack/places' && document.querySelector('[data-slot="fab"]')?.getAttribute('aria-label') === 'Add room'`);
  await click('[data-slot="fab"]'); await wait(`location.hash === '#/unpack/places?dialog=add-room' && document.querySelector('[data-slot="drawer"][data-state="open"] [role="dialog"]') && !document.querySelector('[data-slot="fab"]')`);
  await new Promise((r) => setTimeout(r, 300));
  const mobileSheet = await evaluate(`(() => { const d = document.querySelector('[data-slot="drawer"] [role="dialog"]'); const b = d.querySelector('[data-slot="drawer-body"]'); const r = d.getBoundingClientRect(); const br = b.getBoundingClientRect(); const t = d.innerText; return { bottom: Math.round(r.bottom), width: Math.round(r.width), bodyRight: Math.round(br.right), dialogRight: Math.round(r.right), bodyOverflow: b.scrollHeight > b.clientHeight, innerHeight, innerWidth, activeTag: document.activeElement?.tagName, hasKind: /\\bKind\\b/.test(t), hasTopLevel: /Top level/i.test(t), hasPhoto: /Photo/i.test(t), hasDesc: /Description/i.test(t), hasLabel: /Label|Printed label/i.test(t) }; })()`);
  assert.equal(mobileSheet.bottom, mobileSheet.innerHeight, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.width, mobileSheet.innerWidth, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.bodyRight, mobileSheet.dialogRight, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.bodyOverflow, false, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.activeTag === "INPUT" || mobileSheet.activeTag === "TEXTAREA", false, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.hasKind, false, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.hasTopLevel, false, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.hasPhoto, false, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.hasDesc, false, JSON.stringify(mobileSheet));
  assert.equal(mobileSheet.hasLabel, false, JSON.stringify(mobileSheet));
  await click('[data-slot="drawer"] [role="dialog"] [aria-label="Close drawer"]');
  await wait(`!document.querySelector('[data-slot="drawer"]')`);

  await visit("/unpack/places/workshop", 390);
  assert.equal(await evaluate(`document.querySelector('h1')?.textContent.trim()`), "Workshop");
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="room-racks-list"]')`), true);
  assert.equal(await evaluate(`document.querySelector('[data-slot="fab"]')?.getAttribute('aria-label')`), "Add rack");
  await click('[aria-label="Room actions"]');
  await wait(`document.querySelector('[role="menu"]')`);
  const roomActions = await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e => e.textContent.trim())`);
  assert.deepEqual(roomActions, ["Put away here", "Add item", "Edit room", "Delete room"]);
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, sessionId);
  await call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, sessionId);
  await wait(`!document.querySelector('[role="menu"]')`);
  await click('[data-slot="fab"]');
  await wait(`location.hash === '#/unpack/places/workshop?dialog=add-rack' && document.querySelector('[data-slot="drawer"][data-state="open"] [data-slot="rack-builder"]') && !document.querySelector('[data-slot="fab"]')`);
  await new Promise((r) => setTimeout(r, 300));
  const rackSheet = await evaluate(`(() => { const d = document.querySelector('[data-slot="drawer"] [role="dialog"]'); const b = d.querySelector('[data-slot="drawer-body"]'); const r = d.getBoundingClientRect(); const br = b.getBoundingClientRect(); const t = d.querySelector('form')?.innerText ?? ''; return { bottom: Math.round(r.bottom), width: Math.round(r.width), bodyRight: Math.round(br.right), dialogRight: Math.round(r.right), innerHeight, innerWidth, hasKind: /\\bKind\\b/.test(t), hasInside: /\\bInside\\b|Top level/i.test(t), hasDesc: /Description/i.test(t), hasLabel: /Generate a label|Printed label/i.test(t), activeTag: document.activeElement?.tagName }; })()`);
  assert.equal(rackSheet.bottom, rackSheet.innerHeight, JSON.stringify(rackSheet));
  assert.equal(rackSheet.width, rackSheet.innerWidth, JSON.stringify(rackSheet));
  assert.equal(rackSheet.bodyRight, rackSheet.dialogRight, JSON.stringify(rackSheet));
  assert.equal(rackSheet.hasKind, false, JSON.stringify(rackSheet));
  assert.equal(rackSheet.hasInside, false, JSON.stringify(rackSheet));
  assert.equal(rackSheet.hasDesc, false, JSON.stringify(rackSheet));
  assert.equal(rackSheet.hasLabel, false, JSON.stringify(rackSheet));
  assert.equal(rackSheet.activeTag === "INPUT" || rackSheet.activeTag === "TEXTAREA", false, JSON.stringify(rackSheet));
  // Verify slider drag tracks smoothly even when pointer moves well outside the rail / SVG bounds.
  const colSlider = await evaluate(`(() => { const s = document.querySelector('[data-slot="drawer"] [aria-label="Number of columns"]'); const r = s.getBoundingClientRect(); return { x: r.left + r.width * 0.2, y: r.top + r.height / 2, before: Number(s.getAttribute('aria-valuenow')) }; })()`);
  await call("Input.dispatchMouseEvent", { type: "mousePressed", x: colSlider.x, y: colSlider.y, button: "left", clickCount: 1 }, sessionId);
  await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 385, y: 20, button: "left", buttons: 1 }, sessionId);
  await call("Input.dispatchMouseEvent", { type: "mouseReleased", x: 385, y: 20, button: "left", clickCount: 1 }, sessionId);
  assert.equal(await evaluate(`Number(document.querySelector('[data-slot="drawer"] [aria-label="Number of columns"]')?.getAttribute('aria-valuenow'))`), 6);
  await click('[data-slot="drawer"] [role="dialog"] [aria-label="Close drawer"]');
  await wait(`!document.querySelector('[data-slot="drawer"]')`);

  await visit("/unpack/places/rack-a", 390);
  assert.equal(await evaluate(`document.querySelector('h1')?.textContent.trim()`), "Main parts rack");
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="rack-partitions-list"]')`), true);
  assert.equal(await evaluate(`document.querySelector('[data-slot="rack-partitions-list"]')?.innerText.includes('PWRK01') && document.querySelector('[data-slot="rack-partitions-list"]')?.innerText.includes('SMD box 1') && document.querySelector('[data-slot="rack-partitions-list"]')?.innerText.includes('PWRK03')`), true);
  await click('[aria-label="Edit display name for PWRK03"]');
  await wait(`document.querySelector('[data-slot="drawer"][data-state="open"] [role="dialog"]')`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await evaluate(`document.activeElement?.tagName === 'INPUT'`), false);
  await evaluate(`(() => { const inp = document.querySelector('[data-slot="drawer"] input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, 'USB cables'); inp.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await click('[data-slot="drawer"] button[type="submit"]');
  await wait(`!document.querySelector('[data-slot="drawer"]') && document.querySelector('[data-slot="rack-partitions-list"]')?.innerText.includes('USB cables')`);

  await visit("/unpack"); await click('[data-slot="mobile-bottom-nav"] [aria-label="Labels"]'); await wait(`location.hash === '#/unpack/labels'`);
  await visit("/unpack"); await click('[data-slot="fab"]'); await wait(`location.hash === '#/unpack/items/new'`);

  await visit("/unpack", 1440);
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="mobile-bottom-nav"]')`), false);
  assert.equal(await evaluate(`!!document.querySelector('[data-slot="sidebar"]')`), true);
  assert.equal(await evaluate(`[...document.querySelectorAll('[data-slot="sidebar"] button')].some(b => b.textContent.includes('Add item'))`), false);
  assert.equal(await evaluate(`document.querySelector('[data-slot="business-sidebar-header"]')?.textContent.trim()`), "Unpack");
  assert.equal(await evaluate(`document.querySelector('[data-slot="business-sidebar-header"] img')?.complete && document.querySelector('[data-slot="business-sidebar-header"] img')?.naturalWidth > 0`), true);
  await visit("/unpack/places", 1440);
  await click('[data-slot="fab"]');
  await wait(`location.hash === '#/unpack/places?dialog=add-room' && document.querySelector('[data-slot="drawer"][data-state="open"] [role="dialog"]')`);
  await new Promise((r) => setTimeout(r, 300));
  const desktopDrawer = await evaluate(`(() => { const d = document.querySelector('[data-slot="drawer"] [role="dialog"]'); const r = d.getBoundingClientRect(); const t = d.innerText; return { top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), innerWidth, innerHeight, activeTag: document.activeElement?.tagName, hasKind: /\\bKind\\b/.test(t), hasTopLevel: /Top level/i.test(t) }; })()`);
  assert.ok(desktopDrawer.top > 0 && desktopDrawer.bottom < desktopDrawer.innerHeight && desktopDrawer.right < desktopDrawer.innerWidth, JSON.stringify(desktopDrawer));
  assert.equal(desktopDrawer.activeTag === "INPUT" || desktopDrawer.activeTag === "TEXTAREA", false, JSON.stringify(desktopDrawer));
  assert.equal(desktopDrawer.hasKind, false, JSON.stringify(desktopDrawer));
  assert.equal(desktopDrawer.hasTopLevel, false, JSON.stringify(desktopDrawer));
  await visit("/unpack/places/workshop", 1440);
  await click('[data-slot="fab"]');
  await wait(`location.hash === '#/unpack/places/workshop?dialog=add-rack' && document.querySelector('[data-slot="drawer"][data-state="open"] [data-slot="rack-builder"]')`);
  await new Promise((r) => setTimeout(r, 300));
  const desktopRackDrawer = await evaluate(`(() => { const d = document.querySelector('[data-slot="drawer"] [role="dialog"]'); const r = d.getBoundingClientRect(); return { top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), innerWidth, innerHeight, activeTag: document.activeElement?.tagName }; })()`);
  assert.ok(desktopRackDrawer.top > 0 && desktopRackDrawer.bottom < desktopRackDrawer.innerHeight && desktopRackDrawer.right < desktopRackDrawer.innerWidth && desktopRackDrawer.width > 500, JSON.stringify(desktopRackDrawer));
  assert.equal(desktopRackDrawer.activeTag === "INPUT" || desktopRackDrawer.activeTag === "TEXTAREA", false, JSON.stringify(desktopRackDrawer));
  console.log("Unpack navigation: mobile bottom bar, header destinations, Sync, scanner, FAB and desktop sidebar verified.");
} finally {
  socket?.close(); chrome.kill(); await new Promise((r) => setTimeout(r, 100)); await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}


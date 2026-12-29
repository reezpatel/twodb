import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const axe = require("axe-core");
const origin = process.env.BLOCKS_DOCS_URL ?? "http://127.0.0.1:5174";
const executable = process.env.CHROMIUM ?? "chromium";
const profile = await mkdtemp(join(tmpdir(), "keeper-particle-chromium-"));
const chrome = spawn(executable, ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let socket;
const fail = async (error) => { console.error(error); try { socket?.close(); } catch {} chrome.kill(); await new Promise(r=>setTimeout(r,150)); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); process.exit(1); };
try {
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chromium debugging endpoint timeout: ${stderr}`)), 15_000);
    chrome.stderr.on("data", (chunk) => { stderr += chunk.toString(); const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timer); resolve(match[1]); } });
    chrome.once("error", reject);
    chrome.once("exit", (code) => reject(new Error(`Chromium exited (${code}): ${stderr}`)));
  });
  socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  const events = [];
  socket.onmessage = ({ data }) => { const message = JSON.parse(data); if (message.id) { const item = pending.get(message.id); if (item) { pending.delete(message.id); message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result); } } else events.push(message); };
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })); });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  await call("Page.enable", {}, sessionId); await call("Runtime.enable", {}, sessionId); await call("Log.enable", {}, sessionId);
  const evaluate = async (expression) => { const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text); return result.result.value; };
  const waitFor = async (expression, label) => { for (let n = 0; n < 100; n++) { if (await evaluate(`Boolean(${expression})`)) return; await new Promise((r) => setTimeout(r, 60)); } throw new Error(`${label}: ${await evaluate("document.body.innerText.slice(0,1200)")}\n${JSON.stringify(events.filter(e => e.method === "Runtime.exceptionThrown" || e.method === "Log.entryAdded"))}`); };
  const click = (text) => evaluate(`(() => { const e = [...document.querySelectorAll('button,a')].find(e => e.textContent.trim() === ${JSON.stringify(text)} || e.getAttribute('aria-label') === ${JSON.stringify(text)}); if (!e) throw new Error('Missing control: ${text}'); e.click(); return true; })()`);
  const axeCheck = async () => { const result = await evaluate(`(async () => { if (!window.axe) { ${axe.source}; } return await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa'] } }).then(r => r.violations.map(v => ({ id:v.id, impact:v.impact, nodes:v.nodes.map(n => ({target:n.target,summary:n.failureSummary})) }))); })()`); return result; };

  // The viewer loads the registry in the real Docs application. No test-only route list.
  // Run `pnpm blocks` first; BLOCKS_DOCS_URL can point at another running viewer.
  await call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
  await call("Page.navigate", { url: `${origin}/#keeper` }, sessionId);
  await waitFor("document.querySelector('iframe')?.contentDocument?.body?.innerText.includes('Boards with a point of view')", "Keeper particle in Docs");
  await call("Page.navigate", { url: `${origin}/particle.html?id=keeper#/keeper` }, sessionId);
  await waitFor("document.body.innerText.includes('Boards with a point of view')", "Board cards with chips");
  const status = await evaluate(`({online:document.querySelector('[data-slot="app-shell-header"] [data-slot="chip"]')?.textContent,privacy:[...document.querySelectorAll('[data-slot="keeper-board-card"] [data-slot="chip"]')].map(c=>c.textContent),cards:[...document.querySelectorAll('[data-slot="keeper-board-card"]')].map(c=>({role:c.getAttribute('role'),tabIndex:c.tabIndex}))})`);
  assert.equal(status.online,"Online","Online is a Chip");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-slot=\"app-shell-header\"] [data-slot=\"chip\"]')).fontSize"), "11px", "Small Chips use the compact typography role");
  assert.deepEqual(status.privacy,["Shared","Private"],"Privacy labels are Chips");
  assert(status.cards.every(c=>c.role==="link"&&c.tabIndex===0),"Every whole card is a keyboard-accessible link");
  await evaluate(`(()=>{const card=document.querySelector('[data-slot="keeper-board-card"]');const footer=[...card.querySelectorAll('[data-slot="stack"]')].at(-1);footer.click()})()`);
  await waitFor("location.hash.includes('/boards/board-product') && document.body.innerText.includes('Newest pins first')", "Click anywhere on the card opens the board");
  await call("Page.navigate", { url: `${origin}/particle.html?id=keeper#/keeper` }, sessionId);
  await waitFor("document.body.innerText.includes('Boards with a point of view')", "Cards for keyboard test");
  await evaluate(`document.querySelector('[data-slot="keeper-board-card"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
  await waitFor("location.hash.includes('/boards/board-product')", "Enter opens the board");
  console.log("Online/privacy Chips and whole-card pointer/keyboard opening passed.");
  await call("Page.navigate", { url: `${origin}/#keeper` }, sessionId);
  await waitFor("[...document.querySelectorAll('button')].some(b=>b.getAttribute('aria-label')==='Screen')", "Docs screen picker");
  const paths = await evaluate(`(async()=>{const picker=[...document.querySelectorAll('button')].find(b=>b.getAttribute('role')==='combobox'&&b.getAttribute('aria-label')==='Screen');picker.click();await new Promise(r=>setTimeout(r,100));return [...document.querySelectorAll('[role="option"]')].map(e=>e.getAttribute('data-value')||e.textContent);})()`);
  assert.equal(paths.length, 71, "Every registered Keeper screen is tested");
  const checked = [];
  for (const width of [1440, 390]) {
    for (const path of paths) {
      await call("Page.navigate", { url: `${origin}/particle.html?id=keeper#${path}` }, sessionId);
      await waitFor(`document.body.innerText.includes('Keeper') && !document.body.innerText.includes('Labelled mock screens')`, `${path} render`);
      await new Promise((resolve) => setTimeout(resolve, 220));
      const overflow = await evaluate("document.documentElement.scrollWidth > window.innerWidth + 1");
      assert.equal(overflow, false, `${path} at ${width}px: horizontal document overflow`);
      if (width === 1440 || path === "/keeper" || path === "/keeper/bookmarks" || path === "/keeper/settings" || path.includes("dialog=")) {
        const violations = await axeCheck();
        if (violations.length) console.log("AXE", width, path, JSON.stringify(violations));
        assert.deepEqual(violations, [], `${path} at ${width}px: axe violations`);
      }
      checked.push(`${width} ${path}`);
    }
  }
  await call("Page.navigate", { url: `${origin}/particle.html?id=keeper#/keeper` }, sessionId);
  await waitFor("document.body.innerText.includes('Boards with a point of view')", "Board-first home route");
  const navigation = await evaluate(`(() => {
    const plus = document.querySelector('[data-slot="business-sidebar-header"] button[aria-label="Quick add"]');
    const footer = document.querySelector('[data-slot="business-sidebar-footer"]');
    const body = document.querySelector('[data-slot="business-sidebar-content"]');
    return { plus: !!plus, footer: [...(footer?.querySelectorAll('[data-slot="business-sidebar-item"]') ?? [])].map(e => e.textContent.trim()), importInBody: body?.textContent.includes('Import'), exportInBody: body?.textContent.includes('Export') };
  })()`);
  assert(navigation.plus, "Quick Add is the plus beside the title");
  assert.deepEqual(navigation.footer, ["Chrome sync1", "Deleted", "Settings"], "Chrome sync, Deleted, and Settings are sidebar footer items");
  assert(!navigation.importInBody && !navigation.exportInBody, "Import and Export are no longer primary navigation items");
  await click("Settings");
  await waitFor("document.body.innerText.includes('Import and export')", "Import and Export live in Settings");
  await click("Import");
  await waitFor("document.body.innerText.includes('Import bookmarks')", "Settings Import opens the import screen");
  await click("Settings");
  await click("Export");
  await waitFor("document.body.innerText.includes('Export your library')", "Settings Export opens the export screen");
  await call("Page.navigate", { url: `${origin}/particle.html?id=keeper#/keeper` }, sessionId);
  await waitFor("document.body.innerText.includes('Boards with a point of view')", "Home after settings navigation");
  await click("Quick add");
  await waitFor("document.body.innerText.includes('Quick add')", "Quick Add opens");
  await click("Save bookmark");
  await click("Bookmarks");
  await waitFor("document.body.innerText.includes('Your private library')", "Library navigation");
  await waitFor("document.body.innerText.includes('A useful reference')", "In-memory bookmark appears");
  for (const width of [1440, 390]) {
    await call("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 1000, deviceScaleFactor: 1, mobile: width === 390 }, sessionId);
    await call("Page.navigate", { url: `${origin}/particle.html?id=keeper#/keeper/profiles` }, sessionId);
    await waitFor("document.body.innerText.includes('Work Chrome') && document.body.innerText.includes('One bookmark needs your decision')", `Chrome sync at ${width}px`);
    assert.equal(await evaluate("document.querySelectorAll('[role=\"tablist\"][aria-label=\"Chrome profiles\"] [role=\"tab\"]').length"), 3, "Profiles use the shared Tabs atom");
    await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.includes('Review change'))", "Conflict action available");
    assert(!(await evaluate("document.body.innerText.includes('Generation')")), "Technical generation counters stay out of the page");
    assert(!(await evaluate("document.body.innerText.includes('Keep the folders you choose') || document.body.innerText.includes('Connect another browser') || Boolean(document.querySelector('[data-slot=\"page-header\"]'))")), "The Chrome sync header and connection hint stay removed");
    assert(!(await evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Connect Chrome'))")), "No unsupported pairing action is shown");
    assert(!(await evaluate("document.body.innerText.includes('Compare both retained versions')")), "Conflict comparison stays in the review dialog");
    await click("Review change");
    await waitFor("document.body.innerText.includes('Compare both retained versions')", "Conflict comparison opens");
    await click("Cancel");
    if (width === 390) await click("Show menu");
    await evaluate(`document.querySelector('[role="tab"][data-value="profile-personal"]').click()`);
    await waitFor("document.body.innerText.includes('Up to date') && document.body.innerText.includes('212 bookmarks')", "Healthy profile selection");
    await evaluate(`document.querySelector('[role="tab"][data-value="profile-personal"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
    await waitFor("document.body.innerText.includes('This browser is disconnected') && document.querySelector('[role=\"tab\"][data-value=\"profile-old\"]')?.getAttribute('aria-selected')==='true'", "Arrow keys switch profile tabs");
    if (width === 390) assert(await evaluate("document.querySelector('[data-slot=\"tabs\"]').getAttribute('data-overflow') === 'true'"), "Tab list exposes its overflow controls when narrow");
  }
  console.log("Chrome profile selection, conflict review, and simplified status passed at desktop and phone widths.");
  const exceptions = events.filter((event) => event.method === "Runtime.exceptionThrown");
  assert.deepEqual(exceptions, [], "No browser runtime exceptions");
  console.log(`Keeper particle passed ${checked.length} screen/size checks: ${paths.length} screens at desktop and phone widths, no overflow or runtime exceptions.`);
  console.log("Chromium + axe checks and working Quick Add/navigation/in-memory mutation passed.");} catch (error) { await fail(error); }
try { socket?.close(); } catch {}
chrome.kill();
await new Promise(r=>setTimeout(r,150)); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });


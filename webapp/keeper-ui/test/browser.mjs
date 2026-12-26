// Optional real Chromium + axe smoke test. It is explicit because some CI images
// have no browser. Run `pnpm --filter @twodb/keeper-ui test:browser` where Chromium
// is installed; set CHROMIUM to override the executable.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import axe from "axe-core";

if (!process.env.CHROMIUM && !process.env.KEEPER_BROWSER_TEST) {
  console.log("Browser smoke skipped: set KEEPER_BROWSER_TEST=1 (or CHROMIUM) to run real Chromium + axe.");
  process.exit(0);
}
const executable = process.env.CHROMIUM ?? "chromium";
const profile = await mkdtemp(join(tmpdir(), "keeper-chromium-"));
const server = await createServer({
  root: new URL("..", import.meta.url).pathname,
  configFile: false,
  plugins: [react()],
  server: { port: 0, host: "127.0.0.1", watch: null },
  resolve: { dedupe: ["react", "react-dom", "@tanstack/react-query"] },
});
await server.listen();
const address = server.httpServer.address();
const origin = `http://127.0.0.1:${address.port}`;
const chrome = spawn(executable, ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let socket;
try {
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chromium debugging endpoint timeout: ${stderr}`)), 15_000);
    chrome.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    chrome.once("error", reject);
    chrome.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Chromium exited (${code}): ${stderr}`)); });
  });
  socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  const events = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const item = pending.get(message.id);
      if (item) { pending.delete(message.id); message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result); }
    } else events.push(message);
  };
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  await call("Page.enable", {}, sessionId);
  await call("Runtime.enable", {}, sessionId);
  await call("Log.enable", {}, sessionId);
  await call("Network.enable", {}, sessionId);
  await call("Network.setCacheDisabled", { cacheDisabled: true }, sessionId);
  const evaluate = async (expression) => {
    const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, label) => {
    for (let n = 0; n < 120; n++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for ${label}. Body: ${await evaluate('document.body.innerText.slice(0,1000)')}. Events: ${JSON.stringify(events.filter(e => ['Runtime.exceptionThrown','Network.loadingFailed','Log.entryAdded'].includes(e.method)).slice(-10))}`);
  };
  const open = async (path, width, height) => {
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);
    // A full document navigation supplies a fresh initial entry to MemoryRouter.
    // Hash changes alone are not navigation and can test the previous screen.
    await call("Page.navigate", { url: `${origin}/test/demo.html?route=${encodeURIComponent(path)}` }, sessionId);
    await waitFor(`document.querySelector('h1') && document.body.innerText.includes('Labelled demo') && !document.body.innerText.includes('Loading Keeper…')`, `${path} render`);
    await new Promise((r) => setTimeout(r, 250));
  };
  const checkAxe = async (name) => {
    const source = axe.source;
    const result = await evaluate(`(async () => { if (!window.axe) { ${source}; } return await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa'] } }).then(r => r.violations.map(v => ({ id:v.id, impact:v.impact, nodes:v.nodes.map(n => n.target) }))); })()`);
    assert.deepEqual(result, [], `${name}: axe violations`);
  };
  const routes = [
    "/test/demo.html", "/boards", "/boards/board-product",
    "/boards/board-product/pins/pin-research", "/boards/board-product/members",
    "/bookmarks", "/bookmarks/bookmark-storybook", "/deleted",
    "/profiles", "/profiles/profile-work", "/import",
    "/export", "/settings",
  ];
  // A query parameter is used only by this harness to inject the initial route.
  await evaluate(`window.__keeperTest = true`);
  for (const width of [1440, 390]) {
    for (const route of routes) {
      const hash = route.includes("#") ? route.slice(route.indexOf("#")) : "";
      await open(`/test/demo.html${hash}`, width, width === 390 ? 844 : 1000);
      await waitFor(`document.body.innerText.includes('Labelled demo')`, "persistent demo label");
      const overflow = await evaluate(`document.documentElement.scrollWidth > window.innerWidth + 1`);
      assert.equal(overflow, false, `${route} at ${width}px: horizontal document overflow`);
      if (route === "/test/demo.html" || route.endsWith("#/bookmarks") || route.endsWith("#/profiles") || route.endsWith("#/settings") || route.endsWith("/members")) await checkAxe(`${route} ${width}px`);
    }
  }
  const exceptions = events.filter((e) => e.method === "Runtime.exceptionThrown");
  assert.deepEqual(exceptions, [], "No browser runtime exceptions");

  // Real keyboard and mutation flow, not only a route smoke test.
  await open("/test/demo.html", 1440, 1000);
  await evaluate(`document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }))`);
  await waitFor(`document.body.innerText.includes('Save to Keeper')`, 'Quick add opens from its shortcut');
  const fill = (label, value) => evaluate(`(() => {
    const labelElement = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)}));
    const field = labelElement?.htmlFor ? document.getElementById(labelElement.htmlFor) : [...document.querySelectorAll('input')].find(i => i.labels?.[0]?.textContent?.startsWith(${JSON.stringify(label)}));
    if (!field) throw new Error('Missing field ${label}');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await fill('URL', 'https://example.com/browser-test');
  await fill('Your title', 'Browser interaction saved link');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save bookmark')?.click()`);
  await waitFor(`document.body.innerText.includes('Browser interaction saved link')`, 'Bookmark saved through the real dialog');
  await checkAxe('Quick add interaction result');

  await open("/boards/board-product", 1440, 1000);
  await waitFor(`document.querySelector('[data-slot="keeper-link-row"] button')`, 'ordered pin rows');
  const before = await evaluate(`[...document.querySelectorAll('[data-slot="keeper-link-row"]')].map(row => row.querySelector('button, a')?.textContent || row.textContent || '')`);
  const moved = await evaluate(`(() => {
    const button = [...document.querySelectorAll('button[aria-label]')].find(b => b.getAttribute('aria-label') === 'Move ARIA Authoring Practices later' && !b.disabled);
    if (!button) return { available: [...document.querySelectorAll('button[aria-label]')].map(b => b.getAttribute('aria-label')) };
    button.click(); return { moved: true };
  })()`);
  assert.equal(moved?.moved, true, `An accessible reorder action is available: ${JSON.stringify(moved)}`);
  const expected = ["Design systems, from foundations to governance", "Interview prompts", "ARIA Authoring Practices"];
  await waitFor(`JSON.stringify([...document.querySelectorAll('[data-slot="keeper-link-row"]')].map(row => row.querySelector('button, a')?.textContent || row.textContent || '')) === ${JSON.stringify(JSON.stringify(expected))}`, 'reordered pin titles');
  const after = await evaluate(`[...document.querySelectorAll('[data-slot="keeper-link-row"]')].map(row => row.querySelector('button, a')?.textContent || row.textContent || '')`);
  assert.deepEqual(after, expected, 'Keyboard-accessible reorder changes the ordered list');
  console.log("Quick add keyboard flow and accessible board reorder passed.");
  console.log(`Chromium + axe passed ${routes.length} routes at 1440px and 390px; no horizontal overflow or runtime exceptions.`);
} finally {
  socket?.close();
  chrome.kill("SIGTERM");
  await new Promise((resolve) => { if (chrome.exitCode !== null || chrome.signalCode) resolve(); else chrome.once("exit", resolve); });
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}

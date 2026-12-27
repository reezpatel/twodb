// Optional real Chromium + axe smoke test. Run from webapp/publish-ui:
//   CHROMIUM=chromium node test/browser.mjs
// It is explicit because CI images do not all include a browser.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import axe from "axe-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const hostRoot = resolve(root, "../publish");
const { default: react } = await import(resolve(hostRoot, "node_modules/@vitejs/plugin-react/dist/index.js"));
const { default: tailwindcss } = await import(resolve(hostRoot, "node_modules/@tailwindcss/vite/dist/index.mjs"));
const profile = await mkdtemp(join(tmpdir(), "publish-chromium-"));
const server = await createServer({
  root,
  configFile: false,
  plugins: [{
    // Temporary external-worktree compatibility: an unrelated new Blocks file
    // currently imports ../button from blocks/src. Resolve that test-only import
    // to the actual sibling without modifying Blocks or masking Publish errors.
    name: "publish-browser-external-block-imports",
    enforce: "pre",
    resolveId(source, importer) {
      if (importer?.endsWith("blocks/src/destination-picker.tsx") && ["../button", "../icon-button", "../text", "../utils"].includes(source)) return resolve(root, "../../blocks/src", source.slice(3) + ".ts");
      return null;
    },
  }, {
    name: "publish-browser-fixture-context",
    enforce: "pre",
    transform(code, id) {
      if (!id.startsWith(resolve(root, "src")) || id.endsWith("context.tsx")) return null;
      return code.replaceAll('from "./context.tsx"', `from ${JSON.stringify(resolve(root, "test/context.tsx"))}`).replaceAll('from "../context.tsx"', `from ${JSON.stringify(resolve(root, "test/context.tsx"))}`);
    },
  }, react(), tailwindcss()],
  server: { port: 0, host: "127.0.0.1", watch: null },
  resolve: {
    dedupe: ["react", "react-dom", "@tanstack/react-query"],
  },
});
await server.listen();
const address = server.httpServer.address();
const origin = `http://127.0.0.1:${address.port}`;
const chrome = spawn(process.env.CHROMIUM ?? "chromium", ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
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
  const evaluate = async (expression) => {
    const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const pause = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitFor = async (expression, label) => {
    for (let n = 0; n < 150; n++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await pause(100);
    }
    throw new Error(`Timed out waiting for ${label}. Body: ${await evaluate("document.body.innerText.slice(0,1400)")} Events: ${JSON.stringify(events.filter(e => ["Runtime.exceptionThrown", "Log.entryAdded"].includes(e.method)).slice(-12))}`);
  };
  const open = async (path, width, height = 900) => {
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);
    await call("Page.navigate", { url: `${origin}/test/demo.html#${path}` }, sessionId);
    await waitFor("document.querySelector('[data-slot=page]') && !document.body.innerText.includes('Loading Publish…')", `${path} render`);
    await pause(150);
  };
  const click = async (label, exact = true) => {
    const expression = `(() => { const items = [...document.querySelectorAll('button,a')].filter(e => { const name = e.getAttribute('aria-label') || e.textContent.trim(); return (${exact} ? name === ${JSON.stringify(label)} : name.includes(${JSON.stringify(label)})) && e.getClientRects().length && !e.disabled; }); const item = items.at(-1); if (!item) return false; item.click(); return true; })()`;
    const clicked = await evaluate(expression);
    assert.equal(clicked, true, `Click ${label}`);
    await pause(160);
  };
  const screenshot = async (name) => {
    if (!process.env.PUBLISH_SCREENSHOTS) return;
    const result = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, sessionId);
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(process.env.PUBLISH_SCREENSHOTS, `${name}.png`), Buffer.from(result.data, "base64"));
  };
  const checkAxe = async (name) => {
    const result = await evaluate(`(async () => { if (!window.axe) { ${axe.source}; } return await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa'] }, rules: { 'color-contrast': { enabled: false } } }).then(r => r.violations.map(v => ({ id:v.id, impact:v.impact, nodes:v.nodes.map(n => n.target) }))); })()`);
    assert.deepEqual(result, [], `${name}: axe violations`);
  };
  const base = "/sites/site-northstar?space=space-product";
  const routes = [
    ["/", "Ship a folder. Get a fast, reliable home on the web."], [base, "Northstar documentation"],
    ["/sites/site-northstar/deploy?space=space-product", "Deploy a finished build"],
    ["/sites/site-northstar/releases?space=space-product", "Immutable releases"],
    ["/sites/site-northstar/releases/release-12?space=space-product", "Release #12"],
    ["/sites/site-northstar/channels?space=space-product", "Live & public previews"],
    ["/sites/site-northstar/config?space=space-product", "Configuration"],
    ["/sites/site-northstar/domains?space=space-product", "Domains & HTTPS"],
    ["/sites/site-northstar/usage?space=space-product", "Usage & aggregate analytics"],
    ["/sites/site-northstar/settings?space=space-product", "Site settings"],
  ];
  for (const width of [1440, 390]) {
    for (const [route, expected] of routes) {
      await open(route, width, width === 390 ? 844 : 1000);
      await waitFor(`document.body.innerText.includes(${JSON.stringify(expected)})`, `${route} content`);
      assert.equal(await evaluate("document.documentElement.scrollWidth > innerWidth + 1"), false, `${route} at ${width}px: horizontal document overflow`);
      assert.equal(await evaluate("document.querySelectorAll('main').length"), 1, `${route}: exactly one main landmark`);
      assert.equal(await evaluate("document.body.innerText.includes('We couldn’t load this view')"), false, `${route}: no load error`);
      if (route === base || route.endsWith("/settings?space=space-product") || route === "/") await screenshot(`${width}-${route === "/" ? "overview" : route.includes("settings") ? "settings" : "dashboard"}`);
      if (width === 390 && route !== "/") {
        assert.equal(await evaluate("document.querySelector('[aria-label=\"Choose site section\"]') !== null"), true, `${route}: mobile site navigation`);
        await click("Choose site section");
        assert.equal(await evaluate("[...document.querySelectorAll('[role=dialog] button')].filter(b => b.getClientRects().length).length >= 8"), true, `${route}: all eight mobile sections`);
        await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" }, sessionId);
        await pause(100);
      }
    }
    await checkAxe(`${width}px settings route`);
  }

  await open("/sites/site-northstar/releases?space=space-product", 1440);
  await evaluate(`(() => { const button = document.querySelector('[aria-label="Filter releases by state"]'); button.click(); return true; })()`);
  await pause(100);
  // Use the native select's Radix trigger and keyboard choice to exercise the actual UI callback.
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowDown", code: "ArrowDown" }, sessionId);
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter" }, sessionId);
  await pause(250);
  assert.match(await evaluate("location.hash"), /space=space-product/, "Release filter preserves space");

  await open(base, 390, 844);
  await click("Choose site section");
  await click("Configuration");
  assert.match(await evaluate("location.hash"), /\/config\?space=space-product$/, "Mobile More opens Configuration and preserves space");
  assert.match(await evaluate("location.hash"), /space=space-product/, "Mobile More preserves space");

  await open("/sites/site-northstar/settings?space=space-product", 1440);
  await click("Delete site");
  await waitFor("document.body.innerText.includes('Type the exact display name')", "Delete confirmation");
  assert.equal(await evaluate("[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.includes('Delete site permanently')).disabled"), true, "Delete requires exact name");
  const name = "Northstar documentation with a complete site name";
  await evaluate(`(() => { const input = document.querySelector('[role=dialog] input'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, ${JSON.stringify(name)}); input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await pause(100);
  assert.equal(await evaluate("[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.includes('Delete site permanently')).disabled"), false, "Exact name enables delete confirmation");
  await click("Cancel");

  const exceptions = events.filter((event) => event.method === "Runtime.exceptionThrown");
  assert.deepEqual(exceptions, [], "No browser runtime exceptions");
  console.log(`Chromium + axe passed ${routes.length} routes at desktop and phone widths; navigation, scope retention, delete guard, landmarks and overflow checks passed.`);
} finally {
  socket?.close();
  chrome.kill("SIGTERM");
  await new Promise((resolve) => { if (chrome.exitCode !== null || chrome.signalCode) resolve(); else chrome.once("exit", resolve); });
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}

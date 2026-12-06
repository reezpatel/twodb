import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const executablePath = process.env.CHROMIUM_PATH;
assert.ok(executablePath, "Set CHROMIUM_PATH to a local Chromium executable");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const shellNames = ["main.js", "styles.css", "manifest.webmanifest", "offline.html", "icon-192.png", "icon-512.png"];
const mime = {
  "main.js": "text/javascript; charset=utf-8",
  "styles.css": "text/css; charset=utf-8",
  "sw.js": "text/javascript; charset=utf-8",
  "manifest.webmanifest": "application/manifest+json",
  "offline.html": "text/html; charset=utf-8",
  "icon-192.png": "image/png",
  "icon-512.png": "image/png",
};

let workerSource = await readFile(path.join(dist, "sw.js"), "utf8");
assert.doesNotMatch(workerSource, /__TWODB_SHELL_VERSION__/);
const updatedWorkerSource = workerSource.replace(/const CACHE_VERSION = "[^"]+";/, 'const CACHE_VERSION = "browser-update-v2";');
assert.notEqual(updatedWorkerSource, workerSource);
const requests = [];
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    requests.push(`${req.method} ${url.pathname}${url.search}`);
    if (url.pathname.startsWith("/api/")) {
      res.writeHead(url.pathname === "/api/session" ? 401 : 200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ private: `do-not-cache-${requests.length}` }));
      return;
    }
    if (url.pathname.startsWith("/plugin-assets/")) {
      res.writeHead(200, { "content-type": "text/javascript", "cache-control": "private, no-store" });
      res.end(`export default ${JSON.stringify(`private-plugin-${requests.length}`)};`);
      return;
    }
    if (url.pathname === "/assets/sw.js") {
      res.writeHead(200, { "content-type": mime["sw.js"], "cache-control": "no-cache", "service-worker-allowed": "/" });
      res.end(workerSource);
      return;
    }
    if (url.pathname.startsWith("/assets/")) {
      const name = url.pathname.slice("/assets/".length);
      if (!(name in mime)) {
        res.writeHead(404, { "cache-control": "no-store" });
        res.end("not found");
        return;
      }
      res.writeHead(200, { "content-type": mime[name], "cache-control": "no-cache" });
      res.end(await readFile(path.join(dist, name)));
      return;
    }
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(await readFile(path.join(dist, "index.html"), "utf8"));
      return;
    }
    res.writeHead(404).end();
  } catch (error) {
    res.writeHead(500).end(String(error));
  }
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
const profileDir = await mkdtemp("/tmp/twodb-console-pwa-profile-");
// A persistent temporary profile avoids Chromium's intentional in-incognito
// installability restriction without touching the developer's real profile.
const context = await chromium.launchPersistentContext(profileDir, { executablePath, headless: true, args: ["--no-sandbox"] });
const browser = context.browser();

try {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const cdp = await context.newCDPSession(page);
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "TwoDB Console", exact: true }).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.waitForFunction(async () => {
    const names = await caches.keys();
    return names.length === 1 && (await (await caches.open(names[0])).keys()).length === 6;
  });

  const registration = await page.evaluate(async () => {
    const value = await navigator.serviceWorker.ready;
    return { scope: value.scope, script: value.active?.scriptURL };
  });
  assert.equal(registration.scope, `${origin}/`);
  assert.equal(registration.script, `${origin}/assets/sw.js`);

  const manifest = await cdp.send("Page.getAppManifest");
  assert.equal(manifest.url, `${origin}/assets/manifest.webmanifest`);
  assert.deepEqual(manifest.errors, []);
  const manifestData = JSON.parse(manifest.data);
  assert.equal(manifestData.start_url, "/");
  assert.equal(manifestData.display, "standalone");
  assert.deepEqual(
    manifestData.icons.map((icon) => icon.sizes),
    ["192x192", "512x512"],
  );
  const installability = await cdp.send("Page.getInstallabilityErrors");
  assert.deepEqual(installability.installabilityErrors, []);
  await page.getByRole("button", { name: "Install console", exact: true }).waitFor();

  const iconSizes = await page.evaluate(async () =>
    Promise.all(
      [192, 512].map(async (size) => {
        const image = new Image();
        image.src = `/assets/icon-${size}.png`;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      }),
    ),
  );
  assert.deepEqual(iconSizes, [
    [192, 192],
    [512, 512],
  ]);

  const initialCache = await inspectCaches(page);
  assert.equal(initialCache.names.length, 1);
  assert.match(initialCache.names[0], /^twodb-console-shell-[a-f0-9]{16}$/);
  assert.deepEqual(initialCache.urls.sort(), shellNames.map((name) => `${origin}/assets/${name}`).sort());

  for (const url of ["/api/private?item=one", "/plugin-assets/demo/ui.js"]) {
    await page.evaluate(async (url) => (await fetch(url)).text(), url);
  }
  const requestCount = requests.length;
  await context.setOffline(true);
  for (const url of ["/api/private?item=one", "/plugin-assets/demo/ui.js"]) {
    await assert.rejects(page.evaluate(async (url) => fetch(url), url));
  }
  assert.equal(requests.length, requestCount, "private offline requests reached the network");

  await page.goto(`${origin}/workspace/deep-link`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "You’re offline", exact: true }).waitFor();
  assert.equal(page.url(), `${origin}/workspace/deep-link`);
  assert.equal(await page.title(), "Offline · TwoDB Console");
  assert.match(await page.locator("main").innerText(), /No private console data has been saved/);
  assert.deepEqual((await inspectCaches(page)).urls.sort(), initialCache.urls.sort());

  await context.setOffline(false);
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  workerSource = updatedWorkerSource;
  await page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration()).update();
  });
  await page.getByRole("button", { name: "Reload to update", exact: true }).waitFor({ timeout: 15_000 });
  const waitingCache = await inspectCaches(page);
  assert.equal(waitingCache.names.length, 2, "new version precaches beside the intact old shell");
  assert.ok(waitingCache.names.includes(initialCache.names[0]));

  await Promise.all([page.waitForURL(origin, { waitUntil: "domcontentloaded" }), page.getByRole("button", { name: "Reload to update", exact: true }).click()]);
  await page.waitForFunction(() => document.readyState !== "loading");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const updatedCache = await inspectCaches(page);
  assert.deepEqual(updatedCache.names, ["twodb-console-shell-browser-update-v2"]);
  assert.deepEqual(updatedCache.urls.sort(), initialCache.urls.sort());
  assert.equal(await page.getByRole("button", { name: "Reload to update", exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    `PWA verified at ${origin}: root worker, ${shellNames.length} cached shell files, offline deep-link fallback, private-data bypass, confirmed update and old-cache cleanup.`,
  );
  console.log(`Chromium installability errors: ${JSON.stringify(installability.installabilityErrors)}`);
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

async function inspectCaches(page) {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const urls = (
      await Promise.all(
        names.map(async (name) => {
          const cache = await caches.open(name);
          return (await cache.keys()).map((request) => request.url);
        }),
      )
    ).flat();
    return { names: names.sort(), urls };
  });
}

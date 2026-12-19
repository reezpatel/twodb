import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type BrowserContext } from "playwright-core";
import { stagePluginForTest } from "../../apps/twodb-console/test/stage-plugin.js";
import { cleanupTestWorkDir } from "../../apps/twodb-console/test/test-utils.js";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Real unpacked extension + real Console; no live plugin id is provisioned. */
export async function extensionBrowserHarness(executablePath: string, harnessOptions: { connect?: boolean; consoleSignIn?: boolean } = {}) {
  const root = path.resolve(import.meta.dirname, "../..");
  const workDir = await fs.mkdtemp("/tmp/twodb-inkeep-extension-browser-");
  const staged = await stagePluginForTest(root, workDir, "plugins/inkeep", "Inkeep (extension browser)");
  const port = await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
    server.on("error", reject);
  });
  const consoleBase = `http://127.0.0.1:${port}`;
  const authSecret = `extension-${crypto.randomUUID()}`;
  const child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
    cwd: path.join(root, "apps/twodb-console"),
    detached: true,
    env: {
      ...process.env,
      WORK_DIR: workDir,
      AUTH_SECRET: authSecret,
      DOMAIN: "localhost",
      CONSOLE_URL: consoleBase,
      PUBLIC_SCHEME: "http",
      HOST: "127.0.0.1",
      PORT: String(port),
      TWODB_DEV_AUTH: "true",
      PRE_INSTALL_PLUGIN: staged.source,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const proxy = (await import("node:http")).createServer(async (req, res) => {
    try {
      const original = new URL(req.url ?? "/", consoleBase);
      const rewritten = original.pathname.replace("/apps/inkeep/", `/apps/${staged.pluginId}/`);
      const target = new URL(rewritten + original.search, consoleBase);
      const headers: Record<string, string | string[]> = {};
      for (const [name, value] of Object.entries(req.headers)) {
        if (["host", "connection", "content-length", "transfer-encoding", "accept-encoding"].includes(name.toLowerCase())) continue;
        if (value !== undefined) headers[name] = value;
      }
      if (req.method === "POST" && original.pathname === "/api/extension-auth/authorize") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        body.pluginIds = [staged.pluginId];
        const response = await fetch(target, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      if (req.method === "GET" && original.pathname === "/api/extension-auth/validate") target.searchParams.set("pluginIds", JSON.stringify([staged.pluginId]));
      const response = await fetch(target, {
        method: req.method,
        headers,
        body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : (req as any),
        duplex: "half",
      } as any);
      let body = Buffer.from(await response.arrayBuffer());
      if (original.pathname === "/api/plugins") {
        const plugins = (JSON.parse(body.toString("utf8")).plugins ?? []).map((plugin: { id: string }) =>
          plugin.id === staged.pluginId ? { ...plugin, id: "inkeep" } : plugin,
        );
        body = Buffer.from(JSON.stringify({ plugins }));
      }
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), "content-length": String(body.byteLength) });
      res.end(body);
    } catch (error) {
      res.writeHead(502);
      res.end(String(error));
    }
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const proxyPort = (proxy.address() as net.AddressInfo).port;
  const base = `http://127.0.0.1:${proxyPort}`;
  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk;
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk;
  });
  const extensionDist = path.join(workDir, "extension");
  await fs.cp(path.join(root, "extension/dist"), extensionDist, { recursive: true });
  const extensionManifest = JSON.parse(await fs.readFile(path.join(extensionDist, "manifest.json"), "utf8"));
  extensionManifest.host_permissions = [`${base}/*`, `${consoleBase}/*`];
  await fs.writeFile(path.join(extensionDist, "manifest.json"), JSON.stringify(extensionManifest));
  const activePage = (await import("node:http")).createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<title>Quick save test</title>https://quick-save.example");
  });
  await new Promise<void>((resolve) => activePage.listen(0, "127.0.0.1", resolve));
  const activeUrl = `http://127.0.0.1:${(activePage.address() as net.AddressInfo).port}/article`;
  let context: BrowserContext | undefined;
  const extraContexts: BrowserContext[] = [];
  try {
    let identity: any;
    for (let attempt = 0; attempt < 300; attempt++) {
      const response = await fetch(`${consoleBase}/api/dev/bootstrap`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(
        () => null,
      );
      if (response?.ok) {
        identity = await response.json();
        break;
      }
      if (child.exitCode !== null) break;
      await delay(100);
    }
    if (!identity) throw new Error(logs.slice(-12_000));
    const key = await fetch(`${consoleBase}/api/workspaces/${identity.workspaceId}/api-keys`, {
      method: "POST",
      headers: { authorization: `Bearer ${identity.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "Browser sync test", pluginIds: [staged.pluginId] }),
    });
    if (!key.ok) throw new Error(await key.text());
    const apiKey = (await key.json()).key;
    context = await chromium.launchPersistentContext(path.join(workDir, "chrome-profile"), {
      executablePath,
      headless: true,
      args: [`--disable-extensions-except=${extensionDist}`, `--load-extension=${extensionDist}`, "--no-sandbox"],
    });
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    if (harnessOptions.connect !== false)
      await worker.evaluate(
        async ({ base, key, workspaceId }) => {
          await chrome.storage.local.set({
            config: { base, apiKey: key, workspaceId, workspaceName: "Browser test", userName: "Owner", machine: "Chrome-test" },
            autoSync: false,
          });
        },
        { base, key: apiKey, workspaceId: identity.workspaceId },
      );
    const openPage = async (name: string) => {
      const page = await context!.newPage();
      await page.goto(`chrome-extension://${extensionId}/${name}.html`);

      return page;
    };
    const options = await openPage("options");
    await options.getByRole("heading", { name: harnessOptions.connect === false ? "Connect to Inkeep" : "Inkeep bookmark sync", exact: true }).waitFor();
    await options.screenshot({ path: "/tmp/inkeep-extension-options.png" });
    const popup = await openPage("popup");
    await popup.getByRole("heading", { name: "Inkeep", exact: true }).waitFor();
    await popup.screenshot({ path: "/tmp/inkeep-extension-popup.png" });
    if (harnessOptions.consoleSignIn) {
      // Simulate an already-authenticated Console user inside Chrome identity.
      // Consent, PKCE redirect and extension key exchange remain entirely real.
      const signature = (await import("node:crypto")).createHmac("sha256", authSecret).update(identity.accessToken).digest("base64");
      const cdp = await context.newCDPSession(popup);
      await cdp.send("Network.setCookie", {
        name: "better-auth.session_token",
        value: encodeURIComponent(`${identity.accessToken}.${signature}`),
        url: base,
        httpOnly: true,
        sameSite: "Lax",
      });
      await cdp.detach();
      await popup.close();
    }
    return {
      context,
      extensionId,
      base,
      activeUrl,
      consoleBase,
      accessToken: identity.accessToken,
      pluginId: staged.pluginId,
      workspaceId: identity.workspaceId,
      apiKey,
      openPage,
      restartWorker: async () => {
        await worker.evaluate(() => self.close());
        await delay(100);
        const [next] = context!.serviceWorkers();
        worker = next ?? (await context!.waitForEvent("serviceworker"));
      },
      sync: async () => {
        const page = await openPage("options");
        await page.evaluate(async () => chrome.runtime.sendMessage({ type: "syncNow" }));
        await page.close();
      },
      addBrowser: async () => {
        const extra = await chromium.launchPersistentContext(path.join(workDir, `chrome-profile-${extraContexts.length}`), {
          executablePath,
          headless: true,
          args: [`--disable-extensions-except=${extensionDist}`, `--load-extension=${extensionDist}`, "--no-sandbox"],
        });
        extraContexts.push(extra);
        let worker = extra.serviceWorkers()[0] ?? (await extra.waitForEvent("serviceworker"));
        await worker.evaluate(
          async ({ base, key, workspaceId }) => {
            await chrome.storage.local.set({
              config: { base, apiKey: key, workspaceId, workspaceName: "Browser test", userName: "Owner", machine: "Chrome-second" },
              autoSync: false,
            });
          },
          { base, key: apiKey, workspaceId: identity.workspaceId },
        );
        const page = await extra.newPage();
        await page.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
        await page.evaluate(async () => {
          await chrome.bookmarks.create({ parentId: "1", title: "Second browser", url: "https://second-browser.example/" });
          await chrome.runtime.sendMessage({ type: "syncNow" });
        });
        return { context: extra, page };
      },
      close: async () => {
        activePage.close();
        proxy.close();
        for (const extra of extraContexts) await extra.close();
        await context?.close();
        if (child.pid)
          try {
            process.kill(-child.pid, "SIGTERM");
          } catch {
            /* stopped */
          }
        await delay(300);
        await cleanupTestWorkDir(workDir);
      },
    };
  } catch (error) {
    activePage.close();
    proxy.close();
    for (const extra of extraContexts) await extra.close();
    await context?.close();
    if (child.pid)
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        /* stopped */
      }
    await delay(300);
    await cleanupTestWorkDir(workDir);
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${logs.slice(-12_000)}`);
  }
}

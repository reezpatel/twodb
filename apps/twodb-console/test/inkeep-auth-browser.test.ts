import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as net from "node:net";
import { chromium } from "playwright-core";
import { stagePluginForTest } from "./stage-plugin.js";
import { cleanupTestWorkDir } from "./test-utils.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";
const executablePath = process.env.CHROMIUM_PATH;
describe("Inkeep extension authorization browser flow", { skip: !enabled }, () => {
  it("renders consent and blocks an unregistered extension before authorization", { timeout: 120_000 }, async () => {
    assert.ok(executablePath);
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-inkeep-auth-browser-");
    const staged = await stagePluginForTest(root, workDir, "plugins/inkeep", "Inkeep (auth browser)");
    const port = await new Promise<number>((resolve, reject) => { const server = net.createServer(); server.listen(0, "127.0.0.1", () => { const address = server.address() as net.AddressInfo; server.close(() => resolve(address.port)); }); server.on("error", reject); });
    const base = `http://localhost:${port}`;
    const child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
      cwd: path.join(root, "apps/twodb-console"), detached: true,
      env: { ...process.env, WORK_DIR: workDir, AUTH_SECRET: `auth-${crypto.randomUUID()}`, DOMAIN: "localhost", CONSOLE_URL: base, PUBLIC_SCHEME: "http", HOST: "127.0.0.1", PORT: String(port), TWODB_DEV_AUTH: "true", PRE_INSTALL_PLUGIN: staged.source, TWODB_EXTENSION_REDIRECT_URIS: "https://extension.chromiumapp.org/" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let logs = ""; child.stdout.on("data", (c) => { logs += c; }); child.stderr.on("data", (c) => { logs += c; });
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      let identity: any;
      for (let i = 0; i < 300; i++) {
        const response = await fetch(`${base}/api/dev/bootstrap`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
        if (response?.ok) { identity = await response.json(); break; }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(identity, logs.slice(-10_000));
      browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
      const context = await browser.newContext();
      const page = await context.newPage();
      const errors: string[] = []; page.on("pageerror", (error) => errors.push(String(error)));
      const verifier = "A".repeat(43);
      const challenge = (await import("node:crypto")).createHash("sha256").update(verifier).digest("base64url");
      const url = new URL(`${base}/authorize/inkeep`); url.searchParams.set("redirect_uri", "https://extension.chromiumapp.org/"); url.searchParams.set("code_challenge", challenge); url.searchParams.set("name", "Browser test");
      await page.setExtraHTTPHeaders({ authorization: `Bearer ${identity.accessToken}` });
      await page.goto(url.toString());
      await page.getByRole("heading", { name: "Connect Inkeep to Chrome" }).waitFor();
      await page.route("https://extension.chromiumapp.org/**", async (route) => { await route.fulfill({ status: 200, contentType: "text/plain", body: "Chrome identity captured the redirect" }); });
      await page.getByRole("button", { name: "Allow connection" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Allow connection" }).isDisabled(), true);
      await page.getByText("Install Inkeep before connecting the extension").waitFor();
      assert.deepEqual(errors, []);
      await page.screenshot({ path: "/tmp/inkeep-authorize-browser.png" });
    } finally {
      await browser?.close();
      if (child.pid) try { process.kill(-child.pid, "SIGTERM"); } catch { /* already stopped */ }
      await new Promise((resolve) => setTimeout(resolve, 500));
      await cleanupTestWorkDir(workDir);
    }
  });
});

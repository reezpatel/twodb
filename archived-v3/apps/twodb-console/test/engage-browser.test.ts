import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";

describe("Engage Google OAuth callback in Chromium", { skip: !enabled }, () => {
  it("automatically consumes the callback and returns to Settings without exposing the code", { timeout: 120_000 }, async () => {
    assert.ok(process.env.CHROMIUM_PATH, "Set CHROMIUM_PATH");
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-engage-browser-");
    const staged = await stagePluginForTest(root, workDir, "plugins/engage", "Engage (browser)");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as net.AddressInfo;
        server.close(() => resolve(address.port));
      });
    });
    const base = `http://localhost:${port}`;
    let child: ChildProcess | undefined;
    let browser: Browser | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        detached: true,
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `engage-browser-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: base,
          PUBLIC_SCHEME: "http",
          HOST: "127.0.0.1",
          PORT: String(port),
          TWODB_DEV_AUTH: "false",
          PRE_INSTALL_PLUGIN: staged.source,
          PLUGIN_WATCH_LOCAL: "false",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout?.on("data", (chunk) => {
        logs += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        logs += chunk;
      });
      for (let attempt = 0; attempt < 300; attempt++) {
        if (
          await fetch(`${base}/healthz`)
            .then((response) => response.ok)
            .catch(() => false)
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ["--no-sandbox"] });
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
      });
      await page.goto(base, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "First time? Register a passkey" }).click();
      await page.locator("input[type=email]").fill("engage-browser@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.locator('nav[data-slot="icon-rail"]').waitFor({ timeout: 20_000 });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      const state = "ZCW0JrZlzthiyf65jyo4bU-MQ3BP-1QzrhSDFs2JZYY";
      const code = "test-only-authorization-code";
      await page.goto(
        `${base}/${staged.pluginId}/oauth/callback?state=${state}&iss=${encodeURIComponent("https://accounts.google.com")}&code=${code}&scope=${encodeURIComponent("email openid https://mail.google.com/")}&authuser=0&prompt=consent`,
        { waitUntil: "networkidle" },
      );
      await page.getByRole("heading", { name: "Google connection failed" }).waitFor({ timeout: 20_000 });
      await page.getByRole("button", { name: "Return to Engage Settings" }).waitFor();
      assert.equal(await page.getByText("Completing Google sign-in…").count(), 0, "the callback was consumed instead of being ignored");
      assert.equal(await page.getByLabel("Google callback URL").count(), 0, "manual callback paste is removed");
      assert.ok(!page.url().includes("code=") && !page.url().includes("state="), "authorization parameters are scrubbed from browser history");
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      if (child && child.exitCode === null && child.signalCode === null) {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
        else child.kill("SIGTERM");
        const force = setTimeout(() => {
          if (child?.pid) process.kill(-child.pid, "SIGKILL");
        }, 7000);
        await Promise.race([new Promise((resolve) => child!.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 6000))]);
        clearTimeout(force);
      }
      await cleanupTestWorkDir(workDir);
    }
  });
});

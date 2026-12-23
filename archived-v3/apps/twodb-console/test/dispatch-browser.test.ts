import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";

describe("Dispatch microfrontend in Chromium", { skip: !enabled }, () => {
  it("mounts the built UI, supports deep links, and creates an enrollment key", { timeout: 90_000 }, async () => {
    const executablePath = process.env.CHROMIUM_PATH;
    assert.ok(executablePath, "Set CHROMIUM_PATH");
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-dispatch-browser-");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as net.AddressInfo;
        server.close(() => resolve(address.port));
      });
    });
    // Stage under a unique id: installing the real `dispatch` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/dispatch", "Dispatch (browser)");
    const route = `/${staged.pluginId}`;
    let child: ChildProcess | undefined;
    let browser: Browser | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `browser-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "false",
          PRE_INSTALL_PLUGIN: staged.source,
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
          S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
          S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
          S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "twodb",
          S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret",
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      child.stdout?.on("data", (chunk) => {
        logs += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        logs += chunk;
      });
      for (let attempt = 0; attempt < 200; attempt++) {
        if (
          await fetch(`http://localhost:${port}/healthz`)
            .then((r) => r.ok)
            .catch(() => false)
        )
          break;
        if (child.exitCode !== null) throw new Error("Console exited");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const errors: string[] = [];
      page.on("console", (message) => {
        if (message.text().startsWith("[outlet") || message.text().startsWith("[plugin page")) console.log(message.text());
      });
      page.on("pageerror", (error) => errors.push(String(error)));
      let uiRequests = 0;
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === `/plugin-assets/${staged.pluginId}/ui.js`) uiRequests++;
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
      });
      await page.goto(`http://localhost:${port}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "First time? Register a passkey" }).click();
      await page.locator("input[type=email]").fill("dispatch-browser@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.locator('nav[data-slot="icon-rail"]').waitFor({ timeout: 20_000 });
      await page.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Your infrastructure, ready to dispatch." }).waitFor({ timeout: 20_000 });
      assert.equal(await page.locator(".dispatch-plugin").count(), 1);
      assert.equal(await page.locator(`link[data-twodb-plugin="${staged.pluginId}"]`).count(), 1);
      await page.getByRole("button", { name: "All runners", exact: true }).click();
      await page.getByText("No runners yet.", { exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, `${route}/runners`);
      await page.getByRole("button", { name: "Add runner", exact: true }).first().click();
      await page.getByRole("dialog").waitFor();
      await page.getByLabel("Friendly name").fill("browser-runner");
      await page.getByRole("button", { name: "Create runner", exact: true }).click();
      await page.getByText("Runner created", { exact: true }).waitFor({ timeout: 10_000 });
      assert.match(await page.getByRole("dialog").innerText(), /twodbrun_/);
      await page.getByRole("button", { name: "Done", exact: true }).click();
      await page.getByRole("table").getByText("browser-runner", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Enrollment keys", exact: true }).click();
      await page.getByRole("button", { name: "New key", exact: true }).click();
      await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Browser fleet");
      await page.getByRole("button", { name: "Create key", exact: true }).click();
      await page.getByText("Enrollment key created", { exact: true }).waitFor({ timeout: 10_000 });
      assert.match(await page.getByRole("dialog").innerText(), /twodbenroll_/);
      await page.getByRole("button", { name: "Done", exact: true }).click();
      await page.getByText("Browser fleet", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Jobs", exact: true }).click();
      await page.getByRole("button", { name: "New job", exact: true }).waitFor();
      await page.getByRole("button", { name: "browser-runner", exact: true }).click();
      await page.getByRole("table").getByText("browser-runner", { exact: true }).waitFor();
      assert.equal(uiRequests, 1, "tab navigation must not reload the microfrontend");
      assert.equal(await page.getByText("Loading plugin…", { exact: true }).count(), 0);
      await page.goto(`http://localhost:${port}${route}/jobs`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "New job", exact: true }).waitFor();
      await page.goBack();
      await page.waitForURL(`**${route}/runners/browser-runner`);
      await page.getByRole("heading", { name: "browser-runner", exact: true }).waitFor();
      await page.getByRole("heading", { name: "Recent jobs", exact: true }).waitFor();
      await page.getByText("No jobs have run on this runner yet.", { exact: true }).waitFor();
      await page.screenshot({ path: "/tmp/twodb-dispatch-browser.png", fullPage: true });
    } catch (error) {
      assert.fail(`${String(error)}\n${logs.slice(-16_000)}`);
    } finally {
      await browser?.close();
      if (child && child.exitCode === null && child.signalCode === null) {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
        else child.kill("SIGTERM");
        const force = setTimeout(() => {
          if (child?.pid) process.kill(-child.pid, "SIGKILL");
        }, 7000);
        await once(child, "close");
        clearTimeout(force);
      }
      await cleanupTestWorkDir(workDir);
    }
  });
});

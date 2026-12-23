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

describe("Tactick consolidation in Chromium", { skip: !enabled }, () => {
  it("uses todo quick-add, smart lists, calendar, habits and workspace defaults", { timeout: 240_000 }, async () => {
    assert.ok(process.env.CHROMIUM_PATH, "Set CHROMIUM_PATH");
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-tactick-browser-");
    const staged = await stagePluginForTest(root, workDir, "plugins/tactick", "Tactick (browser)");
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
          AUTH_SECRET: `tactick-browser-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: base,
          PUBLIC_SCHEME: "http",
          HOST: "127.0.0.1",
          PORT: String(port),
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged.source,
          PLUGIN_WATCH_LOCAL: "false",
          S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
          S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
          S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "twodb",
          S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout?.on("data", (chunk) => { logs += chunk; });
      child.stderr?.on("data", (chunk) => { logs += chunk; });
      let identity: any;
      for (let attempt = 0; attempt < 300; attempt += 1) {
        const response = await fetch(`${base}/api/dev/bootstrap`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
        if (response?.ok) { identity = await response.json(); break; }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(identity, logs.slice(-8000));
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ["--no-sandbox"] });
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      await page.setExtraHTTPHeaders({ authorization: `Bearer ${identity.accessToken}` });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      page.on("response", (response) => { if (response.url().includes("/api/plugins/") && response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
      page.on("console", (message) => { if (message.type() === "error" && !message.text().includes("404 (Not Found)")) errors.push(message.text()); });
      await page.goto(`${base}/${staged.pluginId}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "Create board", exact: true }).first().click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Board name").fill("Personal");
      await dialog.getByRole("button", { name: "Todo", exact: true }).click();
      await dialog.getByRole("button", { name: "Create board", exact: true }).click();
      await page.getByRole("heading", { name: "Todos", exact: true }).waitFor({ timeout: 20_000 });
      const quickAdd = page.getByPlaceholder("Add a todo…");
      await quickAdd.fill("Water plants tomorrow !! #home every week");
      await quickAdd.press("Enter");
      await page.getByText("Water plants", { exact: true }).waitFor({ timeout: 20_000 });
      await page.getByText("Water plants", { exact: true }).click();
      await page.getByLabel("Todo title").waitFor();
      assert.equal(await page.getByLabel("Todo title").inputValue(), "Water plants");
      assert.equal(await page.getByText("Custom fields", { exact: true }).count(), 0);
      assert.equal(await page.getByText("Activity", { exact: true }).count(), 0);
      await page.getByRole("button", { name: "Add sub-ticket", exact: true }).click();
      const subtask = page.getByPlaceholder("Add a sub-ticket…");
      await subtask.fill("Refill pot");
      await subtask.press("Enter");
      await page.getByText("Refill pot", { exact: true }).waitFor({ timeout: 20_000 });
      assert.equal(await page.getByRole("link", { name: "Refill pot", exact: true }).count(), 0);

      await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
      await page.getByText("Water plants", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Calendar", exact: true }).click();
      await page.locator("[data-slot=task-month-grid]").waitFor();
      await page.getByRole("button", { name: "Habits", exact: true }).click();
      await page.getByPlaceholder("New habit — e.g. Read 20 pages").fill("Read");
      await page.getByPlaceholder("New habit — e.g. Read 20 pages").press("Enter");
      await page.getByText("Read", { exact: false }).first().waitFor({ timeout: 20_000 });
      await page.getByRole("button", { name: "Workspace settings", exact: true }).click();
      await page.getByText("Saved for this Space only; it does not redirect or preselect new tickets.").waitFor();
      await page.getByLabel(/Default board for /).click();
      await page.getByRole("option", { name: "Personal (PERSONAL)" }).click();
      await page.waitForTimeout(500);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: "/tmp/tactick-consolidation-browser.png", fullPage: true });
    } finally {
      await browser?.close();
      if (child?.pid) {
        try { process.kill(-child.pid, "SIGKILL"); } catch { /* stopped */ }
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
      await cleanupTestWorkDir(workDir);
    }
  });
});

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

describe("TwoDay microfrontend in Chromium", { skip: !enabled }, () => {
  it("mounts the ported agenda UI, creates a calendar and a timed event, edits and deletes it", { timeout: 240_000 }, async () => {
    const executablePath = process.env.CHROMIUM_PATH;
    assert.ok(executablePath, "Set CHROMIUM_PATH");
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-twoday-browser-");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as net.AddressInfo;
        server.close(() => resolve(address.port));
      });
    });
    // Stage under a unique id: installing the real `twoday` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/twoday", "TwoDay (browser)");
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
          PLUGIN_WATCH_LOCAL: "false",
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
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
      for (let attempt = 0; attempt < 300; attempt++) {
        if (
          await fetch(`http://localhost:${port}/healthz`)
            .then((r) => r.ok)
            .catch(() => false)
        )
          break;
        if (child.exitCode !== null) throw new Error(`Console exited: ${logs.slice(-4000)}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
      });
      await page.goto(`http://localhost:${port}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "First time? Register a passkey" }).click();
      await page.locator("input[type=email]").fill("twoday-browser@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });

      // --- the plugin mounts with its own stylesheet ------------------------------------------------
      await page.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
      await page.locator(".twoday-plugin").waitFor({ timeout: 20_000 });
      assert.equal(await page.locator(`link[data-twodb-plugin="${staged.pluginId}"]`).count(), 1);
      await page.getByRole("heading", { name: "TwoDay", exact: true }).waitFor({ timeout: 10_000 });
      assert.equal(await page.getByText("Make room for your day.", { exact: true }).count(), 1);

      // --- create a calendar in the first Space ----------------------------------------------------
      const nameInput = page.locator(".day-app aside form input[maxlength='200']");
      await nameInput.waitFor({ timeout: 10_000 });
      await nameInput.fill("Personal");
      await page.getByRole("button", { name: "Create calendar" }).click();
      await page.getByRole("button", { name: "● Personal" }).waitFor({ timeout: 10_000 });
      await page.getByRole("heading", { name: "Personal", exact: true }).waitFor({ timeout: 10_000 });

      // --- create a timed event through the editor -------------------------------------------------
      await page.getByRole("button", { name: "New event" }).click();
      const editor = page.locator(".event-editor");
      await editor.waitFor({ timeout: 10_000 });
      await editor.locator("input[maxlength='300']").fill("Ship the migration");
      const start = editor.getByLabel("Start");
      const end = editor.getByLabel("End");
      await start.fill("2026-03-02T09:00");
      await end.fill("2026-03-02T10:00");
      await editor.getByRole("button", { name: "Save event" }).click();
      await editor.waitFor({ state: "detached", timeout: 10_000 });

      // the agenda for March 2026 lists it; the default month is the browser's current month, so switch.
      await page.locator(".day-app .month input[type='month']").fill("2026-03");
      await page.locator(".event-row", { hasText: "Ship the migration" }).first().waitFor({ timeout: 10_000 });
      const rowText = await page.locator(".event-row", { hasText: "Ship the migration" }).first().textContent();
      assert.ok(rowText!.includes("9:00"), `agenda row shows the event's local time: ${rowText}`);
      assert.ok(rowText!.includes("→"), `agenda row shows start → end: ${rowText}`);

      // --- an all-day event round-trips through the same editor ------------------------------------
      await page.getByRole("button", { name: "New event" }).click();
      await editor.waitFor({ timeout: 10_000 });
      await editor.locator("input[maxlength='300']").fill("Region holiday");
      await editor.getByRole("checkbox").check();
      await start.fill("2026-03-05");
      await end.fill("2026-03-06"); // exclusive end: one day
      await editor.getByRole("button", { name: "Save event" }).click();
      await editor.waitFor({ state: "detached", timeout: 10_000 });
      await page.locator(".event-row", { hasText: "Region holiday" }).first().waitFor({ timeout: 10_000 });
      assert.ok((await page.locator(".event-row", { hasText: "Region holiday" }).first().textContent())!.includes("All day"));

      // --- edit the event, then delete it (confirm) -------------------------------------------------
      await page.locator(".event-row", { hasText: "Ship the migration" }).first().click();
      await editor.waitFor({ timeout: 10_000 });
      await editor.locator("input[maxlength='300']").fill("Ship the migration (edited)");
      await editor.getByRole("button", { name: "Save event" }).click();
      await editor.waitFor({ state: "detached", timeout: 10_000 });
      await page.locator(".event-row", { hasText: "Ship the migration (edited)" }).first().waitFor({ timeout: 10_000 });

      await page.locator(".event-row", { hasText: "Ship the migration (edited)" }).first().click();
      await editor.waitFor({ timeout: 10_000 });
      page.once("dialog", (dialog) => void dialog.accept());
      await editor.getByRole("button", { name: "Delete", exact: true }).click();
      await editor.waitFor({ state: "detached", timeout: 10_000 });
      await page.waitForTimeout(500);
      assert.equal(await page.locator(".event-row", { hasText: "Ship the migration" }).count(), 0, "event is gone after delete");

      // --- a reload keeps the calendar + remaining event (server-side state) ------------------------
      await page.reload({ waitUntil: "networkidle" });
      await page.locator(".twoday-plugin").waitFor({ timeout: 20_000 });
      await page.getByRole("button", { name: "● Personal" }).waitFor({ timeout: 10_000 });
      await page.locator(".day-app .month input[type='month']").fill("2026-03");
      await page.locator(".event-row", { hasText: "Region holiday" }).first().waitFor({ timeout: 10_000 });

      assert.deepEqual(errors, [], `no page errors: ${errors.join("; ")}`);
    } finally {
      await browser?.close();
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await cleanupTestWorkDir(workDir);
    }
  });
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { Client } from "pg";
import { chromium, type Browser } from "playwright-core";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";

describe("TwoMail microfrontend in Chromium", { skip: !enabled }, () => {
  it("mounts the original account setup and mail controls inside the console", { timeout: 90_000 }, async () => {
    const executablePath = process.env.CHROMIUM_PATH;
    assert.ok(executablePath, "Set CHROMIUM_PATH");
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-twomail-browser-");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as net.AddressInfo;
        server.close(() => resolve(address.port));
      });
    });
    const staged = await stagePluginForTest(root, workDir, "plugins/twomail", "TwoMail (browser)");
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
            .then((response) => response.ok)
            .catch(() => false)
        )
          break;
        if (child.exitCode !== null) throw new Error("Console exited");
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
      await page.locator("input[type=email]").fill("twomail-browser@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });

      await page.goto(`http://localhost:${port}/${staged.pluginId}`, { waitUntil: "networkidle" });
      await page.locator(".mail-app").waitFor({ timeout: 20_000 });
      await page.getByRole("heading", { name: "TwoMail", exact: true }).waitFor();
      await page.getByRole("heading", { name: "Connect IMAP / SMTP", exact: true }).waitFor();
      await page.getByLabel("Account name", { exact: true }).waitFor();
      await page.getByLabel("Password", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Verify and connect", exact: true }).waitFor();
      await page.getByRole("button", { name: "Sync inbox", exact: true }).waitFor();
      await page.getByRole("button", { name: "Compose", exact: true }).waitFor();
      assert.equal(await page.getByRole("combobox", { name: "Space", exact: true }).locator("option").count(), 1);
      assert.equal(await page.locator(`link[data-twodb-plugin="${staged.pluginId}"]`).count(), 1);
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("heading", { name: "Mail settings", exact: true }).waitFor();
      await page.getByPlaceholder("imap.example.com\nsmtp.example.com", { exact: true }).fill("smtp.example.com\nIMAP.example.com\nsmtp.example.com");
      await page.getByRole("button", { name: "Save settings", exact: true }).click();
      await page.getByText("Saved 2 allowed mail hosts. Changes apply immediately.", { exact: true }).waitFor({ timeout: 5000 });
      assert.equal(await page.getByPlaceholder("imap.example.com\nsmtp.example.com", { exact: true }).inputValue(), "imap.example.com\nsmtp.example.com");
      const savedPolicy = JSON.parse(await fs.readFile(path.join(workDir, "plugins", staged.pluginId, "data", "mail-policy.json"), "utf8"));
      assert.deepEqual(savedPolicy, { allowedHosts: ["imap.example.com", "smtp.example.com"] });
      await page.getByRole("button", { name: "Back to mail", exact: true }).click();
      await page.getByRole("heading", { name: "Connect IMAP / SMTP", exact: true }).waitFor();
      assert.deepEqual(errors, []);
      await page.screenshot({ path: "/tmp/twodb-twomail-browser.png", fullPage: true });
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
      const identifier = `plugin_${staged.pluginId.replaceAll("-", "_")}`;
      const admin = new Client({ connectionString: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb" });
      await admin.connect();
      try {
        await admin.query(`drop schema if exists ${admin.escapeIdentifier(identifier)} cascade`);
        await admin.query(`drop role if exists ${admin.escapeIdentifier(identifier)}`);
      } finally {
        await admin.end();
      }
    }
  });
});

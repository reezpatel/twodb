import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type Page, type Browser } from "playwright-core";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";

/** Dialog helpers: radix portals render outside the plugin root. */
const dialog = (page: Page) => page.locator('[data-radix-popper-content-wrapper], [role="dialog"]').last();
const byLabel = (page: Page, label: string) => page.getByLabel(label, { exact: true });

describe("TwoDrive microfrontend in Chromium", { skip: !enabled }, () => {
  it(
    "mounts the built UI, adds a local backend + virtual storage, uploads, renames, trashes, restores and creates an access key",
    { timeout: 240_000 },
    async () => {
      const executablePath = process.env.CHROMIUM_PATH;
      assert.ok(executablePath, "Set CHROMIUM_PATH");
      const root = path.resolve(import.meta.dirname, "../../..");
      const workDir = await fs.mkdtemp("/tmp/twodb-twodrive-browser-");
      const localRoot = path.join(workDir, "local-backend");
      await fs.mkdir(localRoot, { recursive: true });
      const port = await new Promise<number>((resolve, reject) => {
        const server = net.createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const address = server.address() as net.AddressInfo;
          server.close(() => resolve(address.port));
        });
      });
      // Stage under a unique id: installing the real `twodrive` id would rotate the live plugin's PostgreSQL password.
      const staged = await stagePluginForTest(root, workDir, "plugins/twodrive", "TwoDrive (browser)");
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
        for (let attempt = 0; attempt < 300; attempt++) {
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
        page.on("pageerror", (error) => errors.push(String(error)));
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
        });
        await page.goto(`http://localhost:${port}`, { waitUntil: "networkidle" });
        await page.getByRole("button", { name: "First time? Register a passkey" }).click();
        await page.locator("input[type=email]").fill("drive-browser@example.com");
        await page.getByRole("button", { name: "Create first passkey" }).click();
        await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });

        // --- the plugin mounts inside the console shell with its own styles --------------------------------
        await page.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
        await page.locator(".twodrive-plugin").waitFor({ timeout: 20_000 });
        assert.equal(await page.locator(`link[data-twodb-plugin="${staged.pluginId}"]`).count(), 1);
        await page.getByText("No backends yet — add an S3 bucket or local path in Settings.").waitFor({ timeout: 10_000 });
        await page.getByText("No virtual storage selected").waitFor({ timeout: 10_000 });
        const pluginBox = await page.locator(".twodrive-plugin").boundingBox();
        assert.ok(pluginBox && pluginBox.width > 1000 && pluginBox.height > 500, "the plugin fills the console main area");

        // --- settings: add a local backend through the dialog -----------------------------------------------
        await page.locator(".twodrive-plugin").getByRole("button", { name: "Manage storage" }).click();
        await page.getByRole("button", { name: "Backend", exact: true }).click();
        await page.getByRole("dialog").waitFor({ timeout: 5_000 });
        await byLabel(page, "Name").fill("Browser Disk");
        await page.getByRole("dialog").getByRole("button", { name: "Local path" }).click();
        await byLabel(page, "Root path").fill(localRoot);
        await page.getByRole("button", { name: "Test & save" }).click();
        await page.getByRole("dialog").waitFor({ state: "detached", timeout: 15_000 });
        await page.getByText("browser disk", { exact: true }).first().waitFor({ timeout: 10_000 });

        // --- a virtual storage, set as the default for app files ------------------------------------------
        await page.getByRole("button", { name: "Virtual storage" }).click();
        await page.getByRole("dialog").waitFor({ timeout: 5_000 });
        await byLabel(page, "Name").fill("Drive");
        await page.getByLabel("Backend", { exact: true }).selectOption({ label: "browser disk (local)" });
        await page.getByRole("switch").click();
        await page.getByRole("button", { name: "Create", exact: true }).click();
        await page.getByRole("dialog").waitFor({ state: "detached", timeout: 15_000 });
        await page.locator(".twodrive-plugin aside").getByRole("button", { name: /Drive/ }).waitFor({ timeout: 10_000 });
        assert.equal(await page.locator(".twodrive-plugin aside svg.fill-amber-400").count(), 1, "the default star shows in the sidebar");

        // --- explorer: upload a file, it appears; rename it ------------------------------------------------------
        await page.locator(".twodrive-plugin aside").getByRole("button", { name: /Drive/ }).click();
        await page.getByText("Empty folder — upload a file or create one with an app.").waitFor({ timeout: 10_000 });
        await page.locator("input[type=file]").setInputFiles({ name: "hello.txt", mimeType: "text/plain", buffer: Buffer.from("hello from chromium") });
        await page.getByRole("status").filter({ hasText: "Uploaded 1 file(s)" }).waitFor({ timeout: 15_000 });
        await page.getByRole("cell", { name: "hello.txt", exact: true }).waitFor({ timeout: 10_000 });
        assert.equal(await fs.readFile(path.join(localRoot, "drive/hello.txt"), "utf8"), "hello from chromium", "the upload reached the backend");
        page.once("dialog", (d) => d.accept("renamed.txt"));
        await page.getByRole("button", { name: "Rename" }).click();
        await page.getByRole("cell", { name: "renamed.txt", exact: true }).waitFor({ timeout: 10_000 });

        // --- new folder + trash + restore ----------------------------------------------------------------------
        page.once("dialog", (d) => d.accept("docs"));
        await page.getByRole("button", { name: "New folder" }).click();
        await page.getByRole("cell", { name: "docs", exact: true }).waitFor({ timeout: 10_000 });
        page.once("dialog", (d) => d.accept());
        await page.getByRole("row").filter({ hasText: "renamed.txt" }).getByRole("button", { name: "Delete", exact: true }).click();
        await page.getByRole("cell", { name: "renamed.txt", exact: true }).waitFor({ state: "detached", timeout: 10_000 });
        await page.locator(".twodrive-plugin aside").getByRole("button", { name: "Trash" }).click();
        await page.getByRole("heading", { name: "Trash — Drive" }).waitFor({ timeout: 10_000 });
        await page.getByRole("button", { name: "Restore" }).click();
        await page.getByText("Trash is empty.").waitFor({ timeout: 10_000 });
        await page.locator(".twodrive-plugin aside").getByRole("button", { name: /Drive/ }).click();
        await page.getByRole("cell", { name: "renamed.txt", exact: true }).waitFor({ timeout: 10_000 });

        // --- settings: access key for the S3 surface -------------------------------------------------------------
        await page.locator(".twodrive-plugin aside").getByRole("button", { name: "Settings" }).click();
        await page.getByRole("heading", { name: /Access keys — Drive/ }).waitFor({ timeout: 10_000 });
        await page.getByPlaceholder("Label, e.g. rclone").fill("browser");
        await page.getByRole("button", { name: "New key" }).click();
        await page.getByText("Copy the secret now — it will not be shown again.").waitFor({ timeout: 10_000 });
        const secretText = (await page.getByText("Copy the secret now — it will not be shown again.").locator("..").innerText()).replace(/\s+/g, " ");
        assert.match(secretText, /TD[A-Za-z0-9]+ \/ [A-Za-z0-9_-]{16,}/, "the key id / secret pair is shown once");

        assert.deepEqual(errors, [], `page errors: ${errors.join("\n")}\n${logs.slice(-4000)}`);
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
    },
  );
});

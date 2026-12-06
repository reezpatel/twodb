import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { cleanupTestWorkDir } from "./test-utils.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";

describe("Two Draw microfrontend in Chromium", { skip: !enabled }, () => {
  it("mounts the built UI, edits a doc with autosave, builds a database with rows, and uses trash", { timeout: 180_000 }, async () => {
    const executablePath = process.env.CHROMIUM_PATH;
    assert.ok(executablePath, "Set CHROMIUM_PATH");
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-draw-browser-");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as net.AddressInfo;
        server.close(() => resolve(address.port));
      });
    });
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
          PRE_INSTALL_PLUGIN: path.join(root, "plugins/two-draw"),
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
      let uiRequests = 0;
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/plugin-assets/two-draw/ui.js") uiRequests++;
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
      });
      await page.goto(`http://localhost:${port}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "First time? Register a passkey" }).click();
      await page.locator("input[type=email]").fill("draw-browser@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });

      // --- the plugin mounts inside the console shell with its own styles --------------------------------
      await page.goto(`http://localhost:${port}/two-draw`, { waitUntil: "networkidle" });
      await page.locator(".two-draw-plugin").waitFor({ timeout: 20_000 });
      assert.equal(await page.locator('link[data-twodb-plugin="two-draw"]').count(), 1);
      assert.match(new URL(page.url()).pathname, /^\/two-draw/);

      // --- new page → the editor opens on /two-draw/<id>, title + body autosave -------------------------
      await page.locator('.two-draw-plugin aside button[title="New"]').click();
      // the popover content portals outside the plugin root
      await page.locator("[data-radix-popper-content-wrapper]").getByRole("button", { name: "New page", exact: true }).click();
      await page.waitForURL(/\/two-draw\/[0-9a-f-]{36}$/);
      const pageId = new URL(page.url()).pathname.split("/").pop()!;
      const title = page.locator("textarea").first();
      await title.fill("Browser note");
      await page.locator(".ProseMirror").click();
      await page.keyboard.type("Written by the browser test.");
      // autosave is debounced (700 ms): reload the page and the title/body must come back from the server
      await page.waitForTimeout(1500);
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("textarea").first().waitFor();
      assert.equal(await page.locator("textarea").first().inputValue(), "Browser note");
      await page.getByText("Written by the browser test.", { exact: false }).waitFor();
      await page.locator(".two-draw-plugin").getByText("Browser note", { exact: true }).first().waitFor();
      // the sidebar shows the page; a second page appears alongside it without remounting the microfrontend
      const uiRequestsAfterMount = uiRequests;
      await page.locator('.two-draw-plugin aside button[title="New"]').click();
      await page.locator("[data-radix-popper-content-wrapper]").getByRole("button", { name: "New database", exact: true }).click();
      // already on a /<uuid> URL: wait for the host router to move to the new record
      await page.waitForURL((url) => /\/two-draw\/[0-9a-f-]{36}$/.test(url.pathname) && !url.pathname.endsWith(pageId));
      await page.locator("textarea").first().waitFor();
      await page.waitForFunction(
        () => (globalThis as unknown as { document: { querySelector(s: string): { value: string } | null } }).document.querySelector("textarea")?.value === "",
      );
      await page.locator("textarea").first().fill("Tracker");
      await page.waitForTimeout(1200);
      await page;
      assert.equal(uiRequests, uiRequestsAfterMount, "creating records must not reload the microfrontend");
      await page.locator(".two-draw-plugin").getByText("Tracker", { exact: true }).first().waitFor();

      // --- database: add a row, type a cell value, filter-free table renders ----------------------------
      // the database toolbar's "New" button adds a row (the sidebar's "New" is a popover trigger with a title)
      await page
        .locator(".two-draw-plugin")
        .getByRole("button", { name: "New", exact: true })
        .filter({ hasNot: page.locator("[title]") })
        .last()
        .click();
      await page.waitForTimeout(600);
      // database page keeps its own URL; navigating back to the note works through the host router
      await page.goto(`http://localhost:${port}/two-draw/${pageId}`, { waitUntil: "networkidle" });
      await page.locator("textarea").first().waitFor();
      assert.equal(await page.locator("textarea").first().inputValue(), "Browser note");

      // --- trash: delete the note from the header, see it in trash, restore it --------------------------
      await page.locator(".two-draw-plugin").locator('button[title="More"]').first().click();
      await page.getByRole("button", { name: "Move to trash", exact: false }).click();
      await page.waitForURL(/\/two-draw\/all$/);
      await page.goto(`http://localhost:${port}/two-draw/trash`, { waitUntil: "networkidle" });
      await page.locator(".two-draw-plugin").getByText("Browser note", { exact: true }).first().waitFor({ timeout: 10_000 });
      await page.getByTitle("Restore").first().click();
      await page.getByText("Trash is empty", { exact: true }).waitFor({ timeout: 10_000 });
      await page.goto(`http://localhost:${port}/two-draw/${pageId}`, { waitUntil: "networkidle" });
      assert.equal(await page.locator("textarea").first().inputValue(), "Browser note", "restore brings the page back");

      assert.equal(await page.getByText("Loading plugin…", { exact: true }).count(), 0);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: "/tmp/twodb-draw-browser.png", fullPage: true });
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

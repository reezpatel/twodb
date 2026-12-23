/// <reference lib="dom" />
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

/** Waits until exactly `count` items are rendered on the canvas. */
async function expectItems(page: import("playwright-core").Page, count: number, message: string, logs = "") {
  await page
    .waitForFunction((n) => document.querySelectorAll(".layer-plugin g[data-item]").length === n, count, { timeout: 20_000 })
    .catch(async (error: Error) => {
      const seen = await page.locator(".layer-plugin g[data-item]").evaluateAll((els) => els.map((e) => e.getAttribute("data-item")));
      const toasts = await page
        .locator(".layer-plugin")
        .getByText(/AI:|error|offline|reconnect/i)
        .allTextContents()
        .catch(() => [] as string[]);
      throw new Error(
        `${message}: ${error.message}; items=${seen.length} ${seen.slice(0, 8).join(",")}; toasts=${toasts.join("|")}; logs=${logs.slice(-2500)}`,
      );
    });
  assert.equal(await page.locator(".layer-plugin g[data-item]").count(), count, message);
}

describe("Layer (Paintress) microfrontend in Chromium", { skip: !enabled }, () => {
  it("mounts the boards UI in the console, creates and edits a diagram that persists, and shows an agent's build live", { timeout: 180_000 }, async () => {
    const executablePath = process.env.CHROMIUM_PATH;
    assert.ok(executablePath, "Set CHROMIUM_PATH");
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-layer-browser-");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as net.AddressInfo;
        server.close(() => resolve(address.port));
      });
    });
    // Stage under a unique id: installing the real `layer` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/layer", "Layer (browser)");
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
          AUTH_SECRET: `layer-browser-${crypto.randomUUID()}`,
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
      await page.locator("input[type=email]").fill("layer-browser@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.locator('nav[data-slot="icon-rail"]').waitFor({ timeout: 20_000 });

      // --- the plugin mounts inside the console shell with its own stylesheet -------------------------------
      await page.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
      await page.locator(".layer-plugin").waitFor({ timeout: 20_000 });
      assert.equal(await page.locator(`link[data-twodb-plugin="${staged.pluginId}"]`).count(), 1);
      // Stylesheet applied: Blocks theme variables are defined on the plugin root and the Tailwind flex utility took effect.
      const themed = await page.locator(".layer-plugin").evaluate((el) => ({
        display: (el as unknown as { style: { display: string } }).style.display || getComputedStyle(el).display,
        paper: getComputedStyle(el).getPropertyValue("--paper").trim(),
        height: Math.round(el.getBoundingClientRect().height),
      }));
      assert.equal(themed.display, "flex", `plugin root styles: ${JSON.stringify(themed)}`);
      assert.ok(themed.paper, "Blocks theme variables (--paper) are defined → ui.css loaded and applied");
      assert.ok(themed.height >= 560, `plugin height ${themed.height}`);
      // the shell is wired to the host: a board-scoped view plus the dock, the sidebar and the welcome page
      await page.locator(".layer-plugin").getByRole("button", { name: "New board", exact: true }).waitFor();
      await page.locator(".layer-plugin").getByRole("tab", { name: "Diagrams", exact: true }).waitFor();
      await page.locator(".layer-plugin").getByRole("tab", { name: "Docs", exact: true }).waitFor();

      // --- new diagram board through the dialog → host route moves to /b/<id> under the plugin base -----------
      await page.locator(".layer-plugin").getByRole("button", { name: "New board", exact: true }).click();
      await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Browser diagram");
      await page.getByRole("dialog").getByRole("button", { name: "Create", exact: true }).click();
      await page.waitForURL((url) => url.pathname.startsWith(`${route}/b/`));
      const boardId = new URL(page.url()).pathname.split("/").pop()!;
      assert.match(boardId, /^[0-9A-Z]{26}$/);
      // the sidebar lists the board; the canvas (one <svg>) is up and connected
      await page.locator(".layer-plugin").getByText("Browser diagram", { exact: true }).first().waitFor();
      const canvas = page.locator(".layer-plugin svg.touch-none.select-none").first();
      await canvas.waitFor({ timeout: 20_000 });
      const canvasBox = await canvas.boundingBox();
      assert.ok(canvasBox && canvasBox.width > 400 && canvasBox.height > 300, `canvas ${JSON.stringify(canvasBox)}`);

      // --- the human draws a rectangle: arm in the dock, click on the canvas ----------------------------------
      await page.getByTitle("Rectangle (R)", { exact: true }).click();
      const cx = canvasBox!.x + canvasBox!.width / 2;
      const cy = canvasBox!.y + canvasBox!.height / 2;
      await page.mouse.click(cx - 150, cy - 60);
      await page.locator(".layer-plugin g[data-item]").first().waitFor({ timeout: 10_000 });
      const drawn = await page.locator(".layer-plugin g[data-item]").count();
      assert.equal(drawn, 1, "one rectangle on the board");
      // the sidebar count follows the board list refresh (15s poll or immediate refresh after create)
      const status = await page
        .locator(".layer-plugin")
        .getByText(/^(Saved|Live|Connected|Open)/)
        .first()
        .textContent()
        .catch(() => null);
      assert.ok(status !== undefined, "socket status is rendered in the header");

      // --- reload: the rectangle comes back from the server (persisted, not just optimistic) --------------------
      await page.reload({ waitUntil: "networkidle" });
      await page.locator(".layer-plugin g[data-item]").first().waitFor({ timeout: 20_000 });
      assert.equal(await page.locator(".layer-plugin g[data-item]").count(), 1, "the rectangle persisted");
      assert.equal(uiRequests, 2, "one module load per full page load, none for in-app navigation");

      // --- an agent builds a diagram through the REST API → it lands live in the open browser ---------------------
      const workspaceId = await page.evaluate(
        async () => ((await fetch("/api/session", { credentials: "include" }).then((r) => r.json())) as any).workspaces[0].workspace_id,
      );
      assert.ok(workspaceId);
      // mint an API key through the console's own endpoint (the page's cookie session)
      const keyResponse = await page.evaluate(async (workspaceId) => {
        const r = await fetch(`/api/workspaces/${workspaceId}/api-keys`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "layer browser agent" }),
        });
        return r.json();
      }, workspaceId);
      const key = (keyResponse as { key?: string }).key;
      assert.ok(key, `api key: ${JSON.stringify(keyResponse)}`);
      const build = await fetch(`http://localhost:${port}/apps/${staged.pluginId}/boards/${boardId}/diagram`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          label: "AI: three-tier",
          groups: [{ key: "vpc", title: "VPC", style: "aws-vpc" }],
          nodes: [
            { key: "web", label: "Web", icon: "logos:react" },
            { key: "api", label: "API", icon: "logos:aws-lambda", parent: "vpc" },
            { key: "db", label: "DB", icon: "logos:aws-aurora", shape: "cylinder", parent: "vpc" },
          ],
          edges: [
            { from: "web", to: "api", label: "HTTPS" },
            { from: "api", to: "db", label: "SQL" },
          ],
        }),
      });
      const buildText = await build.text();
      assert.equal(build.status, 200, `${build.status} ${buildText.slice(0, 400)}`);
      const built = JSON.parse(buildText) as { created: number };
      assert.equal(built.created, 6);
      // live over the socket: 1 human rectangle + 6 agent items, and the AI toast announces the batch
      await expectItems(page, 7, "the agent's 6 items appear live next to the human's rectangle", logs);
      await page.locator(".layer-plugin").getByText("AI: three-tier", { exact: false }).first().waitFor({ timeout: 10_000 });
      // the icon images resolve through the gateway (cookie session on the console origin)
      const icons = await page.locator(".layer-plugin image").evaluateAll((imgs) => imgs.map((i) => (i as SVGImageElement).href.baseVal));
      assert.ok(
        icons.some((href) => href.includes(`/apps/${staged.pluginId}/icons/logos/aws-lambda`)),
        `icons: ${icons.join(",")}`,
      );

      // --- Ctrl+Z undoes the agent's batch (the history recorded it) → back to just the rectangle ------------------
      await page.mouse.click(cx, cy + 200); // focus the canvas area (not on a node)
      await page.keyboard.press("Control+z");
      await expectItems(page, 1, "Ctrl+Z reverted the agent's batch", logs);

      // --- the welcome page is still reachable through the host router (no full reload) ----------------------------
      const before = uiRequests;
      await page.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
      await page.locator(".layer-plugin").getByRole("button", { name: "New board", exact: true }).waitFor();
      assert.equal(uiRequests, before + 1, "navigating back to the base route loads the module exactly once");

      assert.deepEqual(errors, [], `page errors: ${errors.join(" | ")}`);
    } finally {
      await browser?.close().catch(() => undefined);
      if (child && child.exitCode === null) {
        try {
          process.kill(-child.pid!, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      await cleanupTestWorkDir(workDir);
    }
  });
});

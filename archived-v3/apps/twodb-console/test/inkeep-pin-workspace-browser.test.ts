import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { stagePluginForTest } from "./stage-plugin.js";
import { cleanupTestWorkDir } from "./test-utils.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";
describe("Inkeep URL pin workspace", { skip: !enabled }, () => {
  it("opens a resizable inspector, restores URL selection, and uses a mobile details page", { timeout: 120_000 }, async () => {
    assert.ok(process.env.CHROMIUM_PATH);
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-inkeep-pin-workspace-");
    const staged = await stagePluginForTest(root, workDir, "plugins/inkeep", "Inkeep (pin workspace)");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as net.AddressInfo;
        server.close(() => resolve(address.port));
      });
      server.on("error", reject);
    });
    const base = `http://localhost:${port}`;
    const authSecret = `pin-workspace-${crypto.randomUUID()}`;
    let child: ChildProcess | undefined;
    let browser: Browser | undefined;
    let page: Page | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        detached: true,
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: authSecret,
          DOMAIN: "localhost",
          CONSOLE_URL: base,
          PUBLIC_SCHEME: "http",
          HOST: "127.0.0.1",
          PORT: String(port),
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged.source,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout?.on("data", (chunk) => {
        logs += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        logs += chunk;
      });
      let identity: any;
      for (let attempt = 0; attempt < 300; attempt++) {
        const response = await fetch(`${base}/api/dev/bootstrap`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(
          () => null,
        );
        if (response?.ok) {
          identity = await response.json();
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(identity, logs.slice(-12_000));
      const invoke = async (method: string, payload: unknown) => {
        const response = await fetch(`${base}/api/plugins/${staged.pluginId}/${method}`, {
          method: "POST",
          headers: { authorization: `Bearer ${identity.accessToken}`, "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: identity.workspaceId, spaceIds: [identity.spaceId], allSpaces: false, payload }),
        });
        const body = await response.json();
        assert.equal(response.status, 200, JSON.stringify(body));
        return body.value;
      };
      const board = await invoke("boards.create", { name: "Design inspiration", description: "A test board" });
      const pin = await invoke("pins.create", {
        boardId: board.id,
        title: "Calm software",
        url: "https://example.com/calm",
        note: "Keep for later",
        tags: ["design"],
      });
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ["--no-sandbox"] });
      page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.setExtraHTTPHeaders({ authorization: `Bearer ${identity.accessToken}` });
      const signature = (await import("node:crypto")).createHmac("sha256", authSecret).update(identity.accessToken).digest("base64");
      await page.context().addCookies([
        {
          name: "better-auth.session_token",
          value: encodeURIComponent(`${identity.accessToken}.${signature}`),
          url: base,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
      await page.goto(`${base}/${staged.pluginId}/boards/${board.id}`);
      await page.getByRole("button", { name: "Open Calm software", exact: true }).click();
      const inspector = page.locator('aside[aria-label="Pin details"]');
      const detailHeading = inspector.getByRole("heading", { name: "Calm software", exact: true });
      await detailHeading.waitFor();
      assert.equal(new URL(page.url()).searchParams.get("pin"), pin.id);
      assert.equal(await page.locator('[data-slot="mobile-pin-detail"]').count(), 0);
      const thumbnail = await page.locator('[data-slot="pin-list-item"]').first().locator('button[aria-label^="Open "]').first().boundingBox();
      const row = await page.locator('[data-slot="pin-list-item"]').first().boundingBox();
      assert.ok(thumbnail && row);
      assert.ok(Math.abs(thumbnail.x + thumbnail.width - (row.x + row.width)) <= 1.1, "thumbnail is flush with the row's right edge");
      assert.ok(Math.abs(thumbnail.y - row.y) <= 1, "thumbnail is flush with the row's top edge");
      assert.ok(Math.abs(thumbnail.height / thumbnail.width - 4 / 3) < 0.02, "thumbnail is a 3:4 portrait");

      const separator = inspector.getByRole("separator", { name: "Resize pin details" });
      await separator.focus();
      await page.keyboard.press("ArrowLeft");
      assert.equal(await separator.getAttribute("aria-valuenow"), "496");
      await page.keyboard.press("ArrowRight");
      assert.equal(await separator.getAttribute("aria-valuenow"), "480");
      // Let the dock finish its width transition before measuring the pointer hit target.
      await page.waitForTimeout(250);
      const handle = await separator.boundingBox();
      assert.ok(handle);
      await page.mouse.move(handle.x + handle.width / 2, handle.y + 100);
      await page.mouse.down();
      await page.mouse.move(handle.x - 48 + handle.width / 2, handle.y + 100, { steps: 4 });
      await page.waitForTimeout(300);
      await page.mouse.up();
      assert.equal(await separator.getAttribute("aria-valuenow"), "528");

      await page.reload();
      await detailHeading.waitFor();
      await page.goBack();
      assert.equal(await inspector.getAttribute("aria-hidden"), "true");
      assert.equal(new URL(page.url()).searchParams.has("pin"), false);
      await page.goForward();
      await detailHeading.waitFor();
      assert.equal(new URL(page.url()).searchParams.get("pin"), pin.id);

      await inspector.getByRole("button", { name: "Pin actions" }).click();
      await Promise.all([
        page.waitForResponse((response) => response.url().endsWith("/pins.refresh") && response.status() === 200),
        page.getByRole("menuitem", { name: "Refresh metadata", exact: true }).click(),
      ]);
      await inspector.getByRole("button", { name: "Pin actions" }).click();
      await page.getByRole("menuitem", { name: "Edit pin", exact: true }).click();
      const edit = page.getByRole("dialog");
      await edit.getByRole("heading", { name: "Edit pin", exact: true }).waitFor();
      await edit.getByLabel("Title").fill("Calm software, edited");
      await edit.getByRole("button", { name: "Save", exact: true }).click();
      await inspector.getByRole("heading", { name: "Calm software, edited", exact: true }).waitFor();
      await inspector.getByRole("button", { name: "Close pin details" }).click();
      assert.equal(await inspector.getAttribute("aria-hidden"), "true");
      assert.equal(new URL(page.url()).searchParams.has("pin"), false);
      await page.goForward();
      assert.equal(new URL(page.url()).searchParams.has("pin"), false, "closing replaces the detail history entry");

      await page.getByRole("button", { name: "Open Calm software, edited", exact: true }).click();
      await page.setViewportSize({ width: 390, height: 844 });
      const mobile = page.locator('[data-slot="mobile-pin-detail"]');
      await mobile.getByRole("heading", { name: "Calm software, edited", exact: true }).waitFor();
      assert.equal(await page.locator('[data-slot="pin-workspace"]').count(), 0);
      await page.goBack();
      await mobile.waitFor({ state: "detached" });
      await page.goForward();
      await mobile.waitFor();
      await page.getByRole("button", { name: "Back to pins", exact: true }).click();
      await mobile.waitFor({ state: "detached" });
      assert.equal(new URL(page.url()).searchParams.has("pin"), false);
      await page.getByRole("button", { name: "Open Calm software, edited", exact: true }).click();
      await mobile.waitFor();
      await mobile.getByRole("button", { name: "Pin actions" }).click();
      await page.getByRole("menuitem", { name: "Delete pin", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
      await mobile.waitFor({ state: "detached" });
      assert.equal(new URL(page.url()).searchParams.has("pin"), false);
      await page.goBack();
      await page.locator('[data-slot="pin-workspace"]').waitFor();
      assert.equal(new URL(page.url()).searchParams.has("pin"), false, "deleting cannot be undone into a dead pin URL");
      assert.deepEqual(await invoke("pins.list", { boardId: board.id }), []);
      assert.deepEqual(errors, []);
    } catch (error) {
      if (page) {
        console.log("DEBUG URL", page.url());
        console.log("DEBUG TEXT", (await page.locator("body").innerText()).slice(0, 12_000));
        await page.screenshot({ path: "/tmp/inkeep-pin-workspace-failure.png", fullPage: true });
      }
      console.log("SERVER LOG", logs.slice(-8_000));
      throw error;
    } finally {
      await browser?.close();
      if (child?.pid)
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          /* stopped */
        }
      await new Promise((resolve) => setTimeout(resolve, 300));
      await cleanupTestWorkDir(workDir);
    }
  });
});

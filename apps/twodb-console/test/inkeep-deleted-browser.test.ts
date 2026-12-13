import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { stagePluginForTest } from "./stage-plugin.js";
import { cleanupTestWorkDir } from "./test-utils.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";
describe("Inkeep Deleted Console UI", { skip: !enabled }, () => {
  it("mounts the built microfrontend, restores and permanently purges", { timeout: 120_000 }, async () => {
    assert.ok(process.env.CHROMIUM_PATH);
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-inkeep-deleted-browser-");
    const staged = await stagePluginForTest(root, workDir, "plugins/inkeep", "Inkeep (Deleted browser)");
    const port = await new Promise<number>((resolve, reject) => { const server = net.createServer(); server.listen(0, "127.0.0.1", () => { const address = server.address() as net.AddressInfo; server.close(() => resolve(address.port)); }); server.on("error", reject); });
    const base = `http://localhost:${port}`;
    let child: ChildProcess | undefined;
    let browser: Browser | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], { cwd: path.join(root, "apps/twodb-console"), detached: true, env: { ...process.env, WORK_DIR: workDir, AUTH_SECRET: `deleted-${crypto.randomUUID()}`, DOMAIN: "localhost", CONSOLE_URL: base, PUBLIC_SCHEME: "http", HOST: "127.0.0.1", PORT: String(port), TWODB_DEV_AUTH: "true", PRE_INSTALL_PLUGIN: staged.source }, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout?.on("data", (chunk) => { logs += chunk; }); child.stderr?.on("data", (chunk) => { logs += chunk; });
      let identity: any;
      for (let i = 0; i < 300; i++) { const response = await fetch(`${base}/api/dev/bootstrap`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null); if (response?.ok) { identity = await response.json(); break; } await new Promise((resolve) => setTimeout(resolve, 100)); }
      assert.ok(identity, logs.slice(-8000));
      const invoke = async (method: string, payload: unknown) => {
        const response = await fetch(`${base}/api/plugins/${staged.pluginId}/${method}`, { method: "POST", headers: { authorization: `Bearer ${identity.accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ workspaceId: identity.workspaceId, spaceIds: [identity.spaceId], allSpaces: false, payload }) });
        const body = await response.json(); assert.equal(response.status, 200, JSON.stringify(body)); return body.value;
      };
      const first = await invoke("bookmarks.create", { url: "deleted-one.invalid", title: "Deleted one" });
      const second = await invoke("bookmarks.create", { url: "deleted-two.invalid", title: "Deleted two" });
      await invoke("bookmarks.delete", { id: first.id }); await invoke("bookmarks.delete", { id: second.id });
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ["--no-sandbox"] });
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.setExtraHTTPHeaders({ authorization: `Bearer ${identity.accessToken}` });
      const errors: string[] = []; page.on("pageerror", (error) => errors.push(String(error)));
      await page.goto(`${base}/${staged.pluginId}`);
      await page.getByRole("button", { name: "Deleted", exact: true }).click();
      await page.getByRole("heading", { name: "Deleted bookmarks" }).waitFor();
      await page.getByText("Deleted one", { exact: true }).waitFor();
      await page.screenshot({ path: "/tmp/inkeep-deleted-browser.png" });
      await page.getByRole("checkbox", { name: "Select Deleted one" }).check();
      await page.getByRole("button", { name: "Restore selected" }).click();
      await page.getByText("Deleted one", { exact: true }).waitFor({ state: "detached" });
      const restored = await invoke("bookmarks.list", {});
      assert.ok(restored.some((bookmark: any) => bookmark.id === first.id));
      await page.getByRole("button", { name: "Empty Deleted" }).click();
      await page.getByRole("heading", { name: "Empty Deleted permanently?" }).waitFor();
      await page.getByRole("dialog").getByRole("button", { name: "Delete permanently" }).click();
      await page.getByText("Deleted is empty.").waitFor();
      const remaining = await invoke("bookmarks.list", {});
      assert.ok(!remaining.some((bookmark: any) => bookmark.id === second.id));
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      if (child?.pid) try { process.kill(-child.pid, "SIGTERM"); } catch { /* stopped */ }
      await new Promise((resolve) => setTimeout(resolve, 300));
      await cleanupTestWorkDir(workDir);
    }
  });
});

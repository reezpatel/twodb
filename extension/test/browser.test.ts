import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SyncState } from "../src/sync/types.js";
import { extensionBrowserHarness } from "./browser-harness.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";
const executablePath = process.env.CHROMIUM_PATH;
describe("Inkeep Chrome MV3 extension", { skip: !enabled }, () => {
  it("opens Console identity directly from Continue to Console", { timeout: 120_000 }, async () => {
    assert.ok(executablePath);
    const harness = await extensionBrowserHarness(executablePath, { connect: false });
    try {
      const { context, base, openPage } = harness;
      const popup = await openPage("popup");
      await popup.getByRole("textbox", { name: "Console URL" }).fill(base);
      const identityPage = await new Promise<import("playwright-core").Page>(async (resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Continue to Console did not open Chrome identity UI")), 10_000);
        const opened = (page: import("playwright-core").Page) => {
          const url = new URL(page.url());
          if (url.origin !== new URL(base).origin || url.pathname !== "/authorize") return;
          clearTimeout(timer);
          context.off("page", opened);
          resolve(page);
        };
        context.on("page", opened);
        try { await popup.getByRole("button", { name: "Continue to Console" }).click({ timeout: 5_000 }); }
        catch (error) { clearTimeout(timer); context.off("page", opened); reject(error); }
      });
      await identityPage.waitForLoadState("domcontentloaded");
      assert.equal(new URL(identityPage.url()).pathname, "/authorize");
      assert.equal(new URL(identityPage.url()).searchParams.get("redirect_uri"), `https://${harness.extensionId}.chromiumapp.org/`);
      assert.match(new URL(identityPage.url()).searchParams.get("code_challenge")!, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(await popup.getByText(/This function must be called during a user gesture/i).count(), 0);
      await popup.screenshot({ path: "/tmp/inkeep-extension-console-sign-in.png" });
    } finally { await harness.close(); }
  });

  it("loads the packaged UI, syncs, saves and survives worker restart", { timeout: 120_000 }, async () => {
    assert.ok(executablePath);
    const harness = await extensionBrowserHarness(executablePath);
    try {
      const { context, base, pluginId, workspaceId, openPage } = harness;
      let options = await openPage("options");
      await options.evaluate(async () => {
        await chrome.bookmarks.create({ parentId: "1", title: "Browser bookmark", url: "https://browser.example/" });
        await chrome.runtime.sendMessage({ type: "syncNow" });
      });
      const state = await options.evaluate(async () => (await chrome.storage.local.get("state")).state as SyncState);
      assert.equal(state.lastError, null, JSON.stringify(state));
      assert.ok(state.lastRev > 0);
      assert.ok(Object.keys(state.snap).some((id) => state.snap[id].title === "Browser bookmark"));
      let changes = await fetch(`${base}/apps/${pluginId}/sync/changes?since=0`, { headers: { authorization: `Bearer ${harness.apiKey}` } }).then((res) => res.json());
      assert.ok(changes.bookmarks.some((bookmark: any) => bookmark.title === "Browser bookmark"));
      const page = await context.newPage();
      await page.goto(harness.activeUrl);
      let popup = await openPage("popup");
      await page.bringToFront();
      await popup.getByText("Quick save test").waitFor();
      await popup.getByRole("button", { name: "Save page" }).click();
      await popup.getByText("Saved to Unfiled").waitFor();
      changes = await fetch(`${base}/apps/${pluginId}/sync/changes?since=0`, { headers: { authorization: `Bearer ${harness.apiKey}` } }).then((res) => res.json());
      assert.ok(changes.bookmarks.some((bookmark: any) => bookmark.url === harness.activeUrl));
      await fetch(`${harness.consoleBase}/api/plugins/${pluginId}/boards.create`, { method: "POST", headers: { authorization: `Bearer ${harness.accessToken}`, "content-type": "application/json" }, body: JSON.stringify({ workspaceId, allSpaces: true, payload: { name: "Quick saves" } }) }).then(async (res) => { assert.equal(res.status, 200, await res.text()); });
      const board = await fetch(`${base}/apps/${pluginId}/boards`, { headers: { authorization: `Bearer ${harness.apiKey}` } }).then((res) => res.json()).then((boards) => boards[0]);
      await popup.close(); popup = await openPage("popup"); await page.bringToFront();
      await popup.locator("select").selectOption(`pin:${board.id}`);
      await popup.getByRole("button", { name: "Save page" }).click();
      await popup.getByText(`Saved to ${board.name}`).waitFor();
      await popup.getByRole("button", { name: "Sync now" }).click();
      await popup.getByText("Sync now").waitFor();
      await popup.screenshot({ path: "/tmp/inkeep-extension-popup-connected.png" });
      await page.close();
      options = await openPage("options");
      await options.getByText("Safety backups").waitFor();
      assert.ok(await options.getByRole("button", { name: "Download" }).count());
      await options.getByRole("combobox").count();
      await options.screenshot({ path: "/tmp/inkeep-extension-options-connected.png" });
      await options.close();
      await harness.sync();
      options = await openPage("options");
      await options.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: "syncNow" });
        await chrome.bookmarks.create({ parentId: "2", title: "After restart", url: "https://after-restart.example/" });
        await chrome.runtime.sendMessage({ type: "syncNow" });
      });
      const afterRestart = await options.evaluate(async () => (await chrome.storage.local.get("state")).state as SyncState);
      assert.equal(afterRestart.lastError, null);
      const second = await harness.addBrowser();
      await second.page.evaluate(async () => chrome.runtime.sendMessage({ type: "syncNow" }));
      const secondBookmarks = await second.page.evaluate(async () => (await chrome.bookmarks.getTree())[0]);
      assert.ok(JSON.stringify(secondBookmarks).includes("Browser bookmark"));
      assert.ok(JSON.stringify(secondBookmarks).includes("After restart"));
      await options.evaluate(async () => chrome.runtime.sendMessage({ type: "syncNow" }));
      const firstBookmarks = await options.evaluate(async () => (await chrome.bookmarks.getTree())[0]);
      assert.ok(JSON.stringify(firstBookmarks).includes("Second browser"));
      const foreign = await fetch(`${base}/api/workspaces/${workspaceId}/api-keys`, { method: "POST" });
      assert.equal(foreign.status, 401);
    } finally { await harness.close(); }
  });
});

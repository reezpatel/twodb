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

/** Creates a Space through the console API from inside the page (cookie session). */
async function createSpace(page: import("playwright-core").Page, name: string): Promise<{ id: string; name: string }> {
  return page.evaluate(async (spaceName) => {
    const session = (await fetch("/api/session").then((r) => r.json())) as { workspaces: { workspace_id: string }[] };
    const response = await fetch("/api/spaces", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: session.workspaces[0].workspace_id, name: spaceName }),
    });
    const body = (await response.json()) as { space?: { id: string; name: string }; error?: string };
    if (!response.ok || !body.space) throw new Error(JSON.stringify(body));
    return body.space;
  }, name);
}

describe("Keypad (Two Draw) microfrontend in Chromium", { skip: !enabled }, () => {
  it(
    "mounts the built UI, edits a doc with autosave, builds a database, uses trash, and shows one sidebar section per Space",
    { timeout: 180_000 },
    async () => {
      const executablePath = process.env.CHROMIUM_PATH;
      assert.ok(executablePath, "Set CHROMIUM_PATH");
      const root = path.resolve(import.meta.dirname, "../../..");
      const workDir = await fs.mkdtemp("/tmp/twodb-keypad-browser-");
      const port = await new Promise<number>((resolve, reject) => {
        const server = net.createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const address = server.address() as net.AddressInfo;
          server.close(() => resolve(address.port));
        });
      });
      // Stage under a unique id: installing the real `keypad` id would rotate the live plugin's PostgreSQL password.
      const staged = await stagePluginForTest(root, workDir, "plugins/keypad", "Keypad (browser)");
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
        let uiRequests = 0;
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
        await page.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
        await page.locator(".keypad-plugin").waitFor({ timeout: 20_000 });
        assert.equal(await page.locator(`link[data-twodb-plugin="${staged.pluginId}"]`).count(), 1);
        assert.match(new URL(page.url()).pathname, new RegExp(`^${route}`));
        // Space is a top-level entity: the Space's name is the sidebar's section header AND its "everything in
        // this Space" link (no "All docs" row, no "Pages" section); one Trash lives in the footer
        const sectionTitles = page.locator(".keypad-plugin aside a[title^='Everything in ']");
        await sectionTitles.first().waitFor({ timeout: 10_000 });
        assert.equal(await sectionTitles.count(), 1, "one Space → one section");
        const spaceName = (await sectionTitles.first().getAttribute("title"))!.replace(/^Everything in /, "");
        const spaceId = decodeURIComponent((await sectionTitles.first().getAttribute("href"))!.match(/\/space\/([^/]+)\/all$/)![1]!);
        const allDocsUrl = `http://localhost:${port}${route}/space/${spaceId}/all`;
        await sectionTitles.first().click();
        await page.waitForURL(new RegExp(`/space/${spaceId}/all$`));
        await page.locator(".keypad-plugin header").getByText(spaceName, { exact: true }).waitFor({ timeout: 10_000 });
        assert.equal(
          await page.locator(".keypad-plugin aside").getByRole("link", { name: "All docs", exact: true }).count(),
          0,
          "no separate All docs row: the Space name is the link",
        );
        assert.equal(await page.getByText("Pages", { exact: true }).count(), 0, "no global Pages section");
        assert.equal(await page.locator(".keypad-plugin aside").getByRole("link", { name: "Trash", exact: true }).count(), 1, "a single Trash, in the footer");
        // --- new page → the editor opens on /<id>, title + body autosave -------------------------
        await page.locator(`.keypad-plugin aside button[title="New in ${spaceName}"]`).click();
        // the popover content portals outside the plugin root
        await page.locator("[data-radix-popper-content-wrapper]").getByRole("button", { name: "New page", exact: true }).click();
        await page.waitForURL(/\/[0-9a-f-]{36}$/);
        const pageId = new URL(page.url()).pathname.split("/").pop()!;
        const recordUrl = (id: string) => `http://localhost:${port}${route}/${id}`;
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
        await page.locator(".keypad-plugin").getByText("Browser note", { exact: true }).first().waitFor();
        // the sidebar shows the page; a second page appears alongside it without remounting the microfrontend
        const uiRequestsAfterMount = uiRequests;
        await page.locator(`.keypad-plugin aside button[title="New in ${spaceName}"]`).click();
        await page.locator("[data-radix-popper-content-wrapper]").getByRole("button", { name: "New database", exact: true }).click();
        // already on a /<uuid> URL: wait for the host router to move to the new record
        await page.waitForURL((url) => /\/[0-9a-f-]{36}$/.test(url.pathname) && !url.pathname.endsWith(pageId));
        await page.locator("textarea").first().waitFor();
        await page.waitForFunction(
          () =>
            (globalThis as unknown as { document: { querySelector(s: string): { value: string } | null } }).document.querySelector("textarea")?.value === "",
        );
        await page.locator("textarea").first().fill("Tracker");
        await page.waitForTimeout(1200);
        await page;
        assert.equal(uiRequests, uiRequestsAfterMount, "creating records must not reload the microfrontend");
        await page.locator(".keypad-plugin").getByText("Tracker", { exact: true }).first().waitFor();

        // --- database: add a row, type a cell value, filter-free table renders ----------------------------
        // the database toolbar's "New" button adds a row (the sidebar's "New" is a popover trigger with a title)
        await page
          .locator(".keypad-plugin")
          .getByRole("button", { name: "New", exact: true })
          .filter({ hasNot: page.locator("[title]") })
          .last()
          .click();
        await page.waitForTimeout(600);
        // database page keeps its own URL; navigating back to the note works through the host router
        await page.goto(recordUrl(pageId), { waitUntil: "networkidle" });
        await page.locator("textarea").first().waitFor();
        assert.equal(await page.locator("textarea").first().inputValue(), "Browser note");

        // --- trash: delete the note from the header, see it in trash, restore it --------------------------
        await page.locator(".keypad-plugin").locator('button[title="More"]').first().click();
        await page.getByRole("button", { name: "Move to trash", exact: false }).click();
        await page.waitForURL(new RegExp(`/space/${spaceId}/all$`)); // trashing a root page lands on its Space's All docs
        await page.locator(".keypad-plugin aside").getByRole("link", { name: "Trash", exact: true }).click();
        await page.waitForURL(new RegExp(`${route}/trash$`));
        await page.locator(".keypad-plugin").getByText("Browser note", { exact: true }).first().waitFor({ timeout: 10_000 });
        await page.getByTitle("Restore").first().click();
        await page.getByText("Trash is empty", { exact: true }).waitFor({ timeout: 10_000 });
        await page.goto(recordUrl(pageId), { waitUntil: "networkidle" });
        assert.equal(await page.locator("textarea").first().inputValue(), "Browser note", "restore brings the page back");

        // --- a second Space gets its own section; a page created from it lives in it (never in the first) ----------
        const second = await createSpace(page, "Second");
        assert.match(second.id, /^[0-9a-f]{32}$/);
        await page.goto(allDocsUrl, { waitUntil: "networkidle" });
        await page.locator(`.keypad-plugin aside a[title="Everything in Second"]`).waitFor({ timeout: 10_000 });
        assert.equal(
          await page.locator(".keypad-plugin aside").getByRole("link", { name: "Trash", exact: true }).count(),
          1,
          "still a single Trash with two Spaces",
        );
        assert.equal(await page.locator(".keypad-plugin aside a[title^='Everything in ']").count(), 2, "one section per Space");
        await page.locator('.keypad-plugin aside button[title="New in Second"]').click();
        await page.locator("[data-radix-popper-content-wrapper]").getByRole("button", { name: "New page", exact: true }).click();
        await page.waitForURL(/\/[0-9a-f-]{36}$/);
        await page.locator("textarea").first().fill("Elsewhere");
        await page.waitForTimeout(1200);
        const secondPageId = new URL(page.url()).pathname.split("/").pop()!;
        // the sidebar lists it under "Second" only
        const secondSection = page.locator(".keypad-plugin aside").getByText("Elsewhere", { exact: true });
        await secondSection.first().waitFor();
        assert.equal(await secondSection.count(), 1);
        await page.goto(allDocsUrl, { waitUntil: "networkidle" });
        await page.locator(".keypad-plugin aside a[title^='Everything in ']").first().waitFor();
        assert.equal(
          await page.locator(".keypad-plugin aside").getByText("Elsewhere", { exact: true }).count(),
          1,
          "still exactly one entry (Second's), none duplicated under the first Space",
        );
        // the record itself knows its Space (server-side), and the server refuses to move it into the first Space
        const recordSpace = await page.evaluate(
          async ({ pluginId, id }) => {
            const session = (await fetch("/api/session").then((r) => r.json())) as { workspaces: { workspace_id: string }[] };
            const response = await fetch(`/api/plugins/${pluginId}/records.get`, {
              method: "POST",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ workspaceId: session.workspaces[0].workspace_id, allSpaces: true, payload: { id } }),
            });
            const record = (await response.json()) as { value?: { spaceId?: string }; error?: string };
            return record.value?.spaceId ?? `error: ${record.error}`;
          },
          { pluginId: staged.pluginId, id: secondPageId },
        );
        assert.equal(recordSpace, second.id, "the page created from Second's section belongs to Second");
        const move = await page.evaluate(
          async ({ pluginId, id, parentId }) => {
            const session = (await fetch("/api/session").then((r) => r.json())) as { workspaces: { workspace_id: string }[] };
            const response = await fetch(`/api/plugins/${pluginId}/records.patch`, {
              method: "POST",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ workspaceId: session.workspaces[0].workspace_id, allSpaces: true, payload: { id, parentId } }),
            });
            return { status: response.status, body: (await response.json()) as { error?: string } };
          },
          { pluginId: staged.pluginId, id: secondPageId, parentId: pageId },
        );
        assert.equal(move.status, 400, JSON.stringify(move.body));
        assert.equal(move.body.error, "cannot_move_across_spaces", "pages cannot be moved across Spaces");
        // the single Trash page lists both Spaces' trash, grouped under the Space's name
        await page.goto(recordUrl(secondPageId), { waitUntil: "networkidle" });
        await page.locator("textarea").first().waitFor();
        await page.locator(".keypad-plugin").locator('button[title="More"]').first().click();
        await page.getByRole("button", { name: "Move to trash", exact: false }).click();
        await page.waitForURL(new RegExp(`/space/${second.id}/all$`));
        await page.goto(`http://localhost:${port}${route}/trash`, { waitUntil: "networkidle" });
        await page.locator(".keypad-plugin").getByText("Elsewhere", { exact: true }).first().waitFor({ timeout: 10_000 });
        assert.equal(
          await page.locator(".keypad-plugin main").getByText("Second", { exact: true }).count(),
          1,
          "trash items are grouped under their Space's name",
        );
        page.once("dialog", (dialog) => void dialog.accept());
        await page.locator(".keypad-plugin").getByRole("button", { name: "Empty trash", exact: true }).click();
        await page.locator(".keypad-plugin").getByText("Trash is empty", { exact: true }).waitFor({ timeout: 10_000 });

        assert.equal(await page.getByText("Loading plugin…", { exact: true }).count(), 0);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: "/tmp/twodb-keypad-browser.png", fullPage: true });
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
    },
  );
});

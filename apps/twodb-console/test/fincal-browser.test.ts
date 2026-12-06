import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";

/** Creates a Space through the console API from inside the page (cookie session). */
async function createSpace(page: Page, name: string): Promise<{ id: string; name: string }> {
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

describe("Fincal microfrontend in Chromium", { skip: !enabled }, () => {
  it("mounts the built UI, creates a Space, records an account + transactions and shows live balances and nav", { timeout: 180_000 }, async () => {
    const executablePath = process.env.CHROMIUM_PATH;
    assert.ok(executablePath, "Set CHROMIUM_PATH");
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-fincal-browser-");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address() as net.AddressInfo;
        server.close(() => resolve(address.port));
      });
    });
    // Stage under a unique id: installing the real `fincal` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/fincal", "Fincal (browser)");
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
      await page.locator("input[type=email]").fill("fincal-browser@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });

      // --- the plugin mounts inside the console shell with its own styles --------------------------------
      await page.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
      await page.locator(".fincal-plugin").waitFor({ timeout: 20_000 });
      assert.equal(await page.locator(`link[data-twodb-plugin="${staged.pluginId}"]`).count(), 1, "the plugin stylesheet is loaded once");
      // the console's first-run bootstrap already made a Space ("default"); with exactly one Space the app opens it
      await page.getByRole("heading", { name: "default" }).waitFor({ timeout: 15_000 });
      assert.match(new URL(page.url()).pathname, new RegExp(`^${route}/s/[^/]+/overview$`));
      const defaultSpaceId = new URL(page.url()).pathname.match(/\/s\/([^/]+)\//)![1]!;

      // --- "All spaces" remembers the last Space and reopens it (legacy behaviour) ----------------------
      await page.locator(".fincal-plugin").getByRole("button", { name: "All spaces" }).click();
      await page.waitForTimeout(500);
      assert.match(new URL(page.url()).pathname, new RegExp(`^${route}/s/${defaultSpaceId}/overview$`), "the last Space is reopened");

      // --- a second Space (through the console API, as the console's own Spaces page does) → the picker shows both --
      const personal = await createSpace(page, "Personal");
      const personalSpaceId = personal.id;
      assert.notEqual(personalSpaceId, defaultSpaceId);
      // the Space list is cached for a minute; a reload picks up the new Space (the in-app create invalidates it itself)
      await page.goto(`http://localhost:${port}${route}/`, { waitUntil: "networkidle" });
      await page.locator(".fincal-plugin").waitFor({ timeout: 20_000 });
      await page.evaluate(() => localStorage.removeItem("fincal.space"));
      await page.locator(".fincal-plugin").getByRole("button", { name: "All spaces" }).click();
      await page.getByRole("heading", { name: "Spaces" }).waitFor({ timeout: 10_000 });
      assert.match(new URL(page.url()).pathname, new RegExp(`^${route}/?$`), "the picker lives at the plugin root");
      const personalLink = page.getByRole("link", { name: "Personal" });
      // the href stays under the plugin's own base route (whatever id it is installed as)
      assert.match((await personalLink.getAttribute("href"))!, new RegExp(`^${route}/s/[^/]+/overview$`));
      await personalLink.click();
      await page.getByRole("heading", { name: "Personal" }).waitFor({ timeout: 15_000 });
      assert.match(new URL(page.url()).pathname, new RegExp(`^${route}/s/${personalSpaceId}/overview$`), "opening a Space shows its overview");

      // --- empty state → "Add account" leads to the accounts page, whose dialog creates the account ------------
      await page.getByRole("link", { name: "Add account" }).click();
      await page.getByRole("button", { name: "Add your first account" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await dialog.getByLabel("Name").fill("HDFC Bank");
      await dialog.getByLabel("Opening balance").fill("10000");
      await dialog.getByRole("button", { name: "Create" }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.getByText("HDFC Bank").first().waitFor({ timeout: 10_000 });
      // back to the overview (through the Personal section of the sidebar): its empty state is gone once an account exists
      const nav = page.locator('[data-slot="nav-sidebar"]');
      /**
       * Sections are listed once per Space, in Space order (the console created "default" first). A Space row is a
       * `nav-item` div whose direct child button is the Space itself; its sections are the nested `nav-item`s.
       */
      const spaceRows = nav.locator('[data-slot="nav-item"]:has(> button)');
      const sectionOf = async (spaceName: string, title: string) => {
        const names = await spaceRows.locator(":scope > button").allTextContents();
        const row = spaceRows.nth(names.findIndex((t) => t.trim() === spaceName));
        return row.locator('[data-slot="nav-item"] > button', { hasText: new RegExp(`^${title}$`) }).last();
      };
      await (await sectionOf("Personal", "Overview")).click();
      assert.equal(new URL(page.url()).pathname.match(/\/s\/([^/]+)\//)![1], personalSpaceId, "the Personal section navigates within the Personal book");
      await page.getByRole("button", { name: "Add transaction" }).waitFor({ timeout: 10_000 });

      // --- record an expense ---------------------------------------------------------------------------
      await page.getByRole("button", { name: "Add transaction" }).click();
      const txn = page.getByRole("dialog");
      await txn.waitFor();
      await txn.getByLabel("Amount").fill("420.50");
      await txn.getByPlaceholder("Merchant or person").fill("Blue Tokai");
      await txn.getByRole("button", { name: "Add", exact: true }).click();
      await txn.waitFor({ state: "hidden" });
      await page.getByText("Blue Tokai").first().waitFor({ timeout: 10_000 });
      // the overview shows the month's spending
      await page.getByText("₹420").first().waitFor({ timeout: 10_000 });

      // --- the accounts page shows the live balance ------------------------------------------------------
      await (await sectionOf("Personal", "Accounts & cards")).click();
      await page.getByRole("heading", { name: "Accounts & cards" }).waitFor({ timeout: 10_000 });
      await page.getByText("HDFC Bank").first().waitFor();
      assert.match(new URL(page.url()).pathname, /\/accounts$/);
      const balanceText = await page
        .locator(".fincal-plugin")
        .getByText(/₹9,580/)
        .first()
        .textContent();
      assert.ok(balanceText, "opening balance − expense, rounded to whole rupees");

      // --- the Space picker in the header switches books -----------------------------------------------
      // --- the Space picker in the header switches books -----------------------------------------------
      const picker = page.getByRole("combobox", { name: "Space" });
      assert.equal(await picker.inputValue(), personalSpaceId);
      // switching keeps the section and shows the other book's own (empty) data
      await picker.selectOption(defaultSpaceId);
      await page.getByRole("button", { name: "Add your first account" }).waitFor({ timeout: 10_000 });
      assert.equal(new URL(page.url()).pathname.match(/\/s\/([^/]+)\//)![1], defaultSpaceId);
      assert.equal(new URL(page.url()).pathname, `${route}/s/${defaultSpaceId}/accounts`);
      assert.equal(await picker.inputValue(), defaultSpaceId);
      assert.equal(await page.locator(".fincal-plugin").getByText("HDFC Bank").count(), 0, "accounts are isolated per Space");
      await picker.selectOption(personalSpaceId);
      await page.getByText("HDFC Bank").first().waitFor({ timeout: 10_000 });
      assert.equal(new URL(page.url()).pathname, `${route}/s/${personalSpaceId}/accounts`);
      // --- the sidebar: "Fincal → All spaces", then one collapsible section per Space with the 12 sections ------
      const spaceButtons = nav.locator('[data-slot="nav-item"] > button').filter({ hasText: /^(default|Personal)$/ });
      assert.equal(await spaceButtons.count(), 2, "one section per Space (the Space row toggles its children)");
      // sections of the active Space
      const personalSections = nav
        .locator('[data-slot="nav-item"] > button')
        .filter({
          hasText: /^(Overview|Transactions|Accounts & cards|Budgets|Envelopes|Goals|Investments|Net worth|Retirement|Analytics|Calculators|Settings)$/,
        });
      // both Space sections are expanded (a Space stays open once it has been the active one); 12 sections each
      assert.equal(await personalSections.count(), 24, "12 sections per Space, two Spaces");
      assert.equal(
        await nav.locator('[data-slot="nav-item"] > button[data-active="true"]').filter({ hasText: "Accounts & cards" }).count(),
        1,
        "the current section is highlighted",
      );
      // a Space row is a toggle (it has children), not a link: clicking it keeps the current page
      await nav
        .locator('[data-slot="nav-item"] > button')
        .filter({ hasText: /^default$/ })
        .click();
      await page.waitForTimeout(300);
      assert.equal(new URL(page.url()).pathname, `${route}/s/${personalSpaceId}/accounts`);

      // --- a calculator page renders (client-side math) ---------------------------------------------------
      // "Calculators" has children, so its row expands (it is not a link); the first child is the finance planner
      await (await sectionOf("Personal", "Calculators")).click();
      await (await sectionOf("Personal", "Finance planning")).click();
      await page.getByRole("heading", { name: "Finance planning" }).waitFor({ timeout: 10_000 });
      assert.equal(new URL(page.url()).pathname, `${route}/s/${personalSpaceId}/calculators/finance-planning`);
      // the A4 planner is portalled into <body> only while printing; the toolbar has the Print button
      assert.equal(await page.getByRole("button", { name: /Print/ }).count(), 1);
      assert.equal(await page.locator("#fp-print-root").count(), 0, "nothing is printed until asked");
      // the bare calculators path redirects to the planner, like the legacy `<Navigate replace>`
      await page.goto(`http://localhost:${port}${route}/s/${personalSpaceId}/calculators`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Finance planning" }).waitFor({ timeout: 10_000 });
      assert.equal(new URL(page.url()).pathname, `${route}/s/${personalSpaceId}/calculators/finance-planning`);
      // a quick calculator renders client-side
      await page.goto(`http://localhost:${port}${route}/s/${personalSpaceId}/calculators/emi`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Loan EMI" }).waitFor({ timeout: 10_000 });
      // an unknown id falls back to the first calculator
      await page.goto(`http://localhost:${port}${route}/s/${personalSpaceId}/calculators/nope`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Loan EMI" }).waitFor({ timeout: 10_000 });

      assert.deepEqual(errors, [], "no uncaught page errors");
    } finally {
      await browser?.close();
      if (child && child.pid) {
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          /* already gone */
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
      await cleanupTestWorkDir(workDir);
    }
  });
});

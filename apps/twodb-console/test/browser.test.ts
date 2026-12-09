import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium } from "playwright-core";

const enabled = process.env.TWODB_BROWSER_TEST === "true";
const executablePath = process.env.CHROMIUM_PATH;

describe("real Chromium console auth and microfrontend", { skip: !enabled }, () => {
  it("registers/signs in with WebAuthn and mounts the built plugin", { timeout: 90_000 }, async () => {
    assert.ok(executablePath, "Set CHROMIUM_PATH to a Chromium executable");
    const root = path.resolve(import.meta.dirname, "../../..");
    const consoleDir = path.join(root, "apps/twodb-console");
    const webappDist = path.join(consoleDir, "webapp/dist");
    await fs.access(path.join(webappDist, "main.js"));
    await fs.access(path.join(webappDist, "styles.css"));
    await fs.access(path.join(root, "plugins/demo/dist/server.js"));
    const workDir = await fs.mkdtemp("/tmp/twodb-console-browser-test-");
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") return reject(new Error("No test port"));
        server.close(() => resolve(address.port));
      });
    });
    const child = spawn(path.join(consoleDir, "node_modules/.bin/tsx"), [path.join(consoleDir, "src/index.ts")], {
      cwd: consoleDir,
      env: {
        ...process.env,
        TWODB_DEV_AUTH: "false",
        WORK_DIR: workDir,
        DOMAIN: "localhost",
        CONSOLE_URL: `http://localhost:${port}`,
        HOST: "127.0.0.1",
        PORT: String(port),
        PUBLIC_SCHEME: "http",
        AUTH_SECRET: `browser-test-${crypto.randomUUID()}`,
        PRE_INSTALL_PLUGIN: path.join(root, "plugins/demo"),
        POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
        S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
        S3_REGION: process.env.S3_REGION ?? "us-east-1",
        S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
        S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "twodb",
        S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret",
        S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE ?? "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let logs = "";
    child.stdout.on("data", (chunk) => {
      logs += chunk;
    });
    child.stderr.on("data", (chunk) => {
      logs += chunk;
    });
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          if ((await fetch(`http://localhost:${port}/healthz`)).ok) break;
        } catch {
          /* starting */
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
      });
      await page.goto(`http://localhost:${port}`, { waitUntil: "networkidle" });
      assert.equal(await page.evaluate(() => Boolean((globalThis as any).PublicKeyCredential)), true);
      await page.getByRole("button", { name: "First time? Register a passkey" }).click();
      await page.locator("input[type=email]").fill("browser-admin@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });
      const rail = page.locator('nav[data-slot="icon-rail"]');
      await rail.waitFor();
      assert.equal(await rail.getAttribute("aria-label"), "Console navigation");
      assert.equal(await rail.evaluate((element) => (globalThis as any).getComputedStyle(element).width), "48px");
      assert.equal(await rail.evaluate((element) => (globalThis as any).getComputedStyle(element).backgroundColor), "rgb(238, 235, 226)");
      assert.equal(await page.locator(".mini-sidebar").count(), 0);
      await page.getByRole("button", { name: "Administration", exact: true }).click();
      try {
        await page.locator(".settings-layout").waitFor({ timeout: 3000 });
      } catch (error) {
        console.error("Settings diagnostics", { url: page.url(), errors, html: (await page.locator("body").innerText()).slice(0, 5000) });
        await page.screenshot({ path: "/tmp/twodb-settings-browser-failure.png", fullPage: true });
        throw error;
      }
      await page.locator(".settings-sidebar").getByRole("button", { name: "Demo Notes", exact: true }).click();
      await page.getByText("RPC surface", { exact: true }).waitFor();
      await page.locator("h1").filter({ hasText: "Demo Notes" }).waitFor();
      assert.match(page.url(), /\/settings\/plugins\/demo$/);
      const settingsNav = page.locator(".settings-sidebar");
      await settingsNav.waitFor();
      assert.equal(await settingsNav.locator('[data-active="true"]').innerText(), "Demo Notes");
      const selectedWorkspaceId = await page.getByRole("combobox", { name: "RPC workspace", exact: true }).inputValue();
      assert.ok(selectedWorkspaceId);
      const rpcUser = page.getByRole("combobox", { name: "RPC user", exact: true });
      assert.equal(await rpcUser.isDisabled(), true);
      assert.ok(await rpcUser.inputValue());
      await page.getByRole("combobox", { name: "RPC Spaces", exact: true }).selectOption("all");
      const invocationRequests: any[] = [];
      await page.route("**/api/plugins/demo/notes.list", async (route) => {
        invocationRequests.push(route.request().postDataJSON());
        await route.continue();
      });
      await page.getByRole("button", { name: /notes\.list/ }).click();
      await page.getByRole("button", { name: "Invoke RPC", exact: true }).click();
      await page.getByText("Invocation successful", { exact: true }).waitFor({ timeout: 10_000 });
      const notesResult = await page.getByLabel("notes.list result").locator("pre").innerText();
      assert.ok(Array.isArray(JSON.parse(notesResult)));
      await page.getByRole("combobox", { name: "RPC Spaces", exact: true }).selectOption("none");
      await page.getByRole("button", { name: "Invoke RPC", exact: true }).click();
      await page.getByText("Invocation successful", { exact: true }).waitFor({ timeout: 10_000 });
      await page.unroute("**/api/plugins/demo/notes.list");
      assert.equal(invocationRequests.length, 2);
      assert.deepEqual(
        invocationRequests.map((request) => request.workspaceId),
        [selectedWorkspaceId, selectedWorkspaceId],
      );
      assert.deepEqual(
        invocationRequests.map((request) => request.spaceIds),
        [[], []],
      );
      assert.deepEqual(
        invocationRequests.map((request) => request.allSpaces),
        [true, false],
      );
      assert.equal(
        invocationRequests.every((request) => !("userId" in request)),
        true,
      );
      await page.getByRole("button", { name: "Stop", exact: true }).click();
      await page.getByRole("button", { name: "Start", exact: true }).waitFor();
      await page.getByText("stopped", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Invoke RPC", exact: true }).isDisabled(), true);
      await page.getByRole("button", { name: "Start", exact: true }).click();
      await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
      await page.getByRole("button", { name: "Invoke RPC", exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Invoke RPC", exact: true }).isEnabled(), true);
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "Reinstall", exact: true }).click();
      await page.getByRole("button", { name: "Reinstall", exact: true }).waitFor({ timeout: 20_000 });
      assert.equal(await page.getByRole("button", { name: "Invoke RPC", exact: true }).isEnabled(), true);
      assert.equal(await page.getByRole("button", { name: "Administration", exact: true }).getAttribute("aria-current"), "page");
      await page.getByRole("button", { name: "Home", exact: true }).click();
      assert.equal(await page.getByText("RPC surface", { exact: true }).count(), 0);
      await page.goBack();
      await page.locator("h1").filter({ hasText: "Demo Notes" }).waitFor();
      assert.match(page.url(), /\/settings\/plugins\/demo$/);
      await page.getByRole("button", { name: "Home", exact: true }).click();
      await page.getByRole("button", { name: "User and workspace", exact: true }).click();
      await page.locator('[data-slot="console-user-popover"]').waitFor();
      assert.equal(await page.locator(".topbar").count(), 0);
      assert.equal(await page.getByText("browser-admin@example.com", { exact: true }).count(), 1);
      const workspace = page.getByRole("radio", { name: "Default", exact: true });
      assert.equal(await workspace.getAttribute("aria-checked"), "true");
      await workspace.click();
      assert.equal(await page.locator('[data-slot="console-user-popover"]').count(), 0);
      await page.getByRole("button", { name: "User and workspace", exact: true }).click();
      await page.getByRole("button", { name: "Create workspace", exact: true }).click();
      await page.getByRole("dialog").waitFor();
      await page.getByRole("textbox", { name: "Name", exact: true }).fill("Research");
      await page.getByRole("dialog").getByRole("button", { name: "Create workspace", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await page.getByRole("button", { name: "User and workspace", exact: true }).click();
      assert.equal(await page.getByRole("radio", { name: "Research", exact: true }).getAttribute("aria-checked"), "true");
      await page.getByRole("radio", { name: "Default", exact: true }).click();
      assert.equal(await page.locator('[data-slot="console-user-popover"]').count(), 0);
      await page.getByRole("button", { name: "User and workspace", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page.getByRole("button", { name: "Sign in with passkey" }).waitFor();
      await page.waitForFunction(
        async () => !(await (globalThis as any).caches.keys()).some((name: string) => name.startsWith("twodb-console-plugin-assets-")),
      );
      assert.equal(await page.evaluate(async () => (await fetch("/api/session")).status), 401);
      await page.getByRole("button", { name: "Sign in with passkey" }).click();
      await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });
      const stored = await page.evaluate(() => ({ ...localStorage }));
      assert.ok(Object.keys(stored).every((key) => key.startsWith("twodb.spaceIds.")));
      assert.ok(Object.values(stored).every((value) => value === "[]"));
      assert.ok(!Object.keys(stored).some((key) => /auth|session|token|credential/i.test(key)));
      assert.equal(await page.evaluate(() => (globalThis as any).document.cookie), "");

      await page.evaluate(async () => {
        await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      });
      await page.reload({ waitUntil: "networkidle" });
      const secondRegistration = await page.evaluate(
        async () => (await fetch("/api/auth/passkey/generate-register-options?context=other%40example.com")).status,
      );
      assert.equal(secondRegistration, 403);
      await page.getByRole("button", { name: "Sign in with passkey" }).click();
      await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });
      await page.getByRole("button", { name: "User and workspace", exact: true }).click();
      assert.equal(await page.getByText("browser-admin@example.com", { exact: true }).count(), 1);
      await page.keyboard.press("Escape");

      const pluginAssetRequests: string[] = [];
      const recordAssetRequest = (request: any) => {
        if (request.url().includes("/plugin-assets/demo/ui.js")) pluginAssetRequests.push(request.url());
      };
      page.on("request", recordAssetRequest);
      page.on("requestfinished", recordAssetRequest);
      // Listen for requests from the root worker too; navigation should not
      // trigger a request in either execution context.
      const serviceWorker = (await page.context().serviceWorkers()[0]) ?? (await page.context().waitForEvent("serviceworker"));
      (serviceWorker as any).on("request", recordAssetRequest);
      await page.getByTitle("Demo Notes").click();
      await page.locator("h2").filter({ hasText: "Demo Notes" }).waitFor();
      const pluginIcon = page.getByTitle("Demo Notes").locator('[data-slot="icon-rail-item-image"]');
      assert.match((await pluginIcon.getAttribute("src")) ?? "", /\/plugin-assets\/demo\/icon\.svg\?v=[a-f0-9]{64}$/);
      await page.waitForFunction(() => {
        const image = document.querySelector<HTMLImageElement>('img[data-slot="icon-rail-item-image"]');
        return Boolean(image?.complete && image.naturalWidth > 0);
      });
      assert.equal(await page.locator('[data-slot="space-footer"]').count(), 0);
      await page.getByRole("button", { name: "User and workspace", exact: true }).click();
      const spacesSection = page.locator('[data-slot="console-user-popover"]').getByText("Spaces", { exact: true });
      const workspaceSection = page.locator('[data-slot="console-user-popover"]').getByText("Workspace", { exact: true });
      assert.ok((await spacesSection.boundingBox())!.y > (await workspaceSection.boundingBox())!.y);
      await page.getByRole("button", { name: "Select spaces", exact: true }).click();
      const firstSpace = page.getByRole("group", { name: "Spaces", exact: true }).getByRole("checkbox").first();
      await firstSpace.waitFor();
      if ((await firstSpace.getAttribute("aria-checked")) !== "true") await firstSpace.click();
      await page.keyboard.press("Escape");
      await page.locator('[data-slot="space-picker-popover"]').waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await page.locator('[data-slot="console-user-popover"]').waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Create a sample note" }).click();
      await page.locator("pre").filter({ hasText: "Microfrontend note" }).waitFor({ timeout: 10_000 });
      const note = JSON.parse(await page.locator("pre").innerText());
      assert.equal(note.title, "Microfrontend note");
      const demoView = page.locator('[data-plugin-id="demo"]');
      const mountedDemo = await demoView.locator(".plugin-outlet > div").elementHandle();
      await page.getByTitle("Home").click();
      assert.equal(await page.locator("h2").filter({ hasText: "Demo Notes" }).isVisible(), false);
      assert.equal(await demoView.isHidden(), true);
      await page.getByTitle("Demo Notes").click();
      await page.locator("h2").filter({ hasText: "Demo Notes" }).waitFor();
      const revisitLoader = page.getByText("Loading plugin…", { exact: true });
      assert.equal(await revisitLoader.isVisible().catch(() => false), false);
      const sameMountedDemo = await demoView.locator(".plugin-outlet > div").evaluate((element, previous) => element === previous, mountedDemo);
      if (!sameMountedDemo)
        console.log(
          "Remount diagnostics",
          await demoView.evaluate((element) => ({ html: element.outerHTML, hidden: (element as HTMLElement).hidden })),
          errors,
        );
      const preservedText = await page.locator("pre").innerText();
      const preservedRequests = pluginAssetRequests.length;
      assert.equal(sameMountedDemo, true);
      assert.equal(preservedText, JSON.stringify(note, null, 2), "plugin state survives navigation");
      assert.ok(preservedRequests >= 1 && preservedRequests <= 2, "initial load imports only Demo's JavaScript asset");
      await page.getByTitle("Administration").click();
      await page.getByRole("heading", { name: "General", exact: true }).waitFor();
      await page.getByRole("heading", { name: "Install TwoDB", exact: true }).waitFor();
      assert.equal(await demoView.isHidden(), true);
      await page.locator(".settings-sidebar").getByRole("button", { name: "Demo Notes", exact: true }).click();
      await page.getByText("RPC surface", { exact: true }).waitFor();
      await page.getByTitle("Demo Notes").click();
      await page.locator("h2").filter({ hasText: "Demo Notes" }).waitFor();
      assert.equal(await page.getByText("RPC surface", { exact: true }).count(), 0);
      assert.equal(pluginAssetRequests.length, 2, "Settings navigation preserves the loaded microfrontend");
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("h2").filter({ hasText: "Demo Notes" }).waitFor();
      await page.waitForFunction(() => Boolean((navigator as any).serviceWorker.controller));
      assert.ok(pluginAssetRequests.length >= 2 && pluginAssetRequests.length <= 4, "reload requests only the versioned JS artifact");
      const pluginCache = await page.evaluate(async () => {
        const cache = await (globalThis as any).caches.open("twodb-console-plugin-assets-v1");
        return (await cache.keys()).map((request: any) => request.url).sort();
      });
      assert.equal(pluginCache.length, 2);
      assert.ok(pluginCache.some((url: string) => /\/plugin-assets\/demo\/ui\.js\?v=[a-f0-9]{64}$/.test(url)));
      assert.ok(pluginCache.some((url: string) => /\/plugin-assets\/demo\/icon\.svg\?v=[a-f0-9]{64}$/.test(url)));
      assert.deepEqual(errors, []);
      const manifest = await page.evaluate(async () => (await (await fetch("/manifest.webmanifest")).json()) as { icons: unknown[] });
      assert.ok(Array.isArray(manifest.icons));
      await page.evaluate(() => (navigator as any).serviceWorker.ready);
      await page.waitForFunction(() => Boolean((navigator as any).serviceWorker.controller));
      const worker = await page.evaluate(async () => ({
        scope: (await (navigator as any).serviceWorker.ready).scope,
        caches: await (globalThis as any).caches.keys(),
      }));
      assert.equal(worker.scope, `http://localhost:${port}/`);
      assert.ok(worker.caches.includes("twodb-console-plugin-assets-v1"));
      const shellName = worker.caches.find((name: string) => name.startsWith("twodb-console-shell-"));
      const cached = await page.evaluate(
        async (shellName) => (await (await (globalThis as any).caches.open(shellName)).keys()).map((request: any) => new URL(request.url).pathname).sort(),
        shellName,
      );
      assert.deepEqual(
        cached,
        [
          "/assets/icon-192.png",
          "/assets/icon-512.png",
          "/assets/main.js",
          "/assets/manifest.webmanifest",
          "/assets/offline.html",
          "/assets/styles.css",
        ].sort(),
      );
      // Installability and offline/update behavior are covered by the dedicated
      // PWA Chromium suite.
    } catch (error) {
      assert.fail(`${String(error)}\n${logs.slice(-8000)}`);
    } finally {
      await browser?.close();
      if (child.exitCode === null && child.signalCode === null) {
        try {
          if (child.pid) process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
        const forceKill = setTimeout(() => {
          try {
            if (child.pid) process.kill(-child.pid, "SIGKILL");
          } catch {
            child.kill("SIGKILL");
          }
        }, 7000);
        await once(child, "close");
        clearTimeout(forceKill);
      }
      const { removeArtifact } = await import("../src/artifacts/integrity.js");
      for (const entry of await fs.readdir(path.join(workDir, "artifacts")).catch(() => [] as string[]))
        await removeArtifact(path.join(workDir, "artifacts", entry));
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });
});

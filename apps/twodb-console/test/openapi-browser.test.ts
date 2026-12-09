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

describe("OpenAPI console documentation", { skip: !enabled }, () => {
  it("generates a spec from the installed HTTP manifest and renders it with local ReDoc", { timeout: 90_000 }, async () => {
    assert.ok(executablePath, "Set CHROMIUM_PATH to a Chromium executable");
    const root = path.resolve(import.meta.dirname, "../../..");
    const consoleDir = path.join(root, "apps/twodb-console");
    const workDir = await fs.mkdtemp("/tmp/twodb-openapi-browser-");
    const source = path.join(workDir, "source");
    await fs.mkdir(path.join(source, "dist"), { recursive: true });
    await fs.mkdir(path.join(source, "assets"), { recursive: true });
    const manifest = JSON.parse(await fs.readFile(path.join(root, "plugins/demo/plugin.json"), "utf8"));
    manifest.http = {
      routes: [
        {
          method: "POST",
          path: "/v1/notes",
          rpc: "notes.create",
          description: "Create a note from an HTTP request",
          openapi: {
            operationId: "createHttpNote",
            summary: "Create an HTTP note",
            tags: ["Notes"],
            requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { title: { type: "string" } } } } } },
          },
        },
      ],
    };
    await fs.writeFile(path.join(source, "plugin.json"), JSON.stringify(manifest));
    for (const file of ["server.js", "ui.js"]) await fs.copyFile(path.join(root, "plugins/demo/dist", file), path.join(source, "dist", file));
    await fs.copyFile(path.join(root, "plugins/demo/assets/icon.svg"), path.join(source, "assets/icon.svg"));
    const port = await new Promise<number>((resolve, reject) => {
      const listener = net.createServer();
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", () => {
        const address = listener.address();
        if (!address || typeof address === "string") return reject(new Error("No test port"));
        listener.close(() => resolve(address.port));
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
        AUTH_SECRET: `openapi-test-${crypto.randomUUID()}`,
        PRE_INSTALL_PLUGIN: source,
        POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
        S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
        S3_REGION: process.env.S3_REGION ?? "us-east-1",
        S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
        S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "twodb",
        S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret",
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let logs = "";
    child.stdout.on("data", (chunk) => (logs += chunk));
    child.stderr.on("data", (chunk) => (logs += chunk));
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      for (let attempt = 0; attempt < 150; attempt++) {
        try {
          if ((await fetch(`http://localhost:${port}/healthz`)).ok) break;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 100));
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
      const legacyEntry = await page.request.get(`http://localhost:${port}/assets/main-BAcPq38o.js`, { headers: { accept: "*/*" }, maxRedirects: 0 });
      assert.equal(legacyEntry.status(), 307);
      assert.equal(legacyEntry.headers().location, "/assets/main.js");
      assert.match(legacyEntry.headers()["cache-control"], /no-store/);
      const legacyEntryHead = await page.request.head(`http://localhost:${port}/assets/main-BAcPq38o.js`, { maxRedirects: 0 });
      assert.equal(legacyEntryHead.status(), 307);
      assert.equal(legacyEntryHead.headers().location, "/assets/main.js");
      const recoveredEntry = await page.request.get(`http://localhost:${port}/assets/main-BAcPq38o.js`, { headers: { accept: "*/*" } });
      assert.equal(recoveredEntry.status(), 200);
      assert.match(recoveredEntry.headers()["content-type"], /javascript/);
      const staleAsset = await page.request.get(`http://localhost:${port}/assets/redoc-obsolete-build.js`, { headers: { accept: "*/*" } });
      assert.equal(staleAsset.status(), 404);
      assert.match(staleAsset.headers()["content-type"], /^application\/json/);
      assert.equal(await staleAsset.text(), '{"error":"not_found"}');
      const historyRoute = await page.request.get(`http://localhost:${port}/openapi`);
      assert.match(historyRoute.headers()["content-type"], /^text\/html/);
      assert.match(await historyRoute.text(), /<div id="root"><\/div>/);
      await page.goto(`http://localhost:${port}`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "First time? Register a passkey" }).click();
      await page.locator("input[type=email]").fill("openapi-admin@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.getByText("Everything in one console", { exact: true }).waitFor({ timeout: 20_000 });
      await page.getByRole("button", { name: "API documentation", exact: true }).click();
      await page.waitForURL(/\/openapi$/);
      assert.match(page.url(), /\/openapi$/);
      const spec: any = await page.evaluate(async () => await (await fetch("/api/openapi.json")).json());
      assert.equal(spec.openapi, "3.1.0");
      assert.equal(spec.paths["/apps/demo/v1/notes"].post.operationId, "createHttpNote");
      assert.equal(spec.servers[0].url, `http://localhost:${port}`);
      assert.equal(await page.getByText("Filter documentation by plugin", { exact: true }).count(), 0);
      assert.equal(await page.getByRole("button", { name: "Refresh", exact: true }).count(), 0);
      await page.getByText("/apps/demo/v1/notes", { exact: true }).first().waitFor({ timeout: 20_000 });
      const showOperation = page.getByRole("button", { name: /Show/ }).first();
      if (await showOperation.count()) await showOperation.click();
      await page.getByText("Create an HTTP note", { exact: true }).first().waitFor({ timeout: 10_000 });
      assert.deepEqual(errors, []);
    } catch (error) {
      assert.fail(`${String(error)}\n${logs.slice(-10000)}`);
    } finally {
      await browser?.close();
      if (child.exitCode === null && child.signalCode === null) {
        try {
          if (child.pid) process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
        const force = setTimeout(() => {
          try {
            if (child.pid) process.kill(-child.pid, "SIGKILL");
          } catch {}
        }, 7000);
        await once(child, "close");
        clearTimeout(force);
      }
      const { removeArtifact } = await import("../src/artifacts/integrity.js");
      for (const entry of await fs.readdir(path.join(workDir, "artifacts")).catch(() => [])) await removeArtifact(path.join(workDir, "artifacts", entry));
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });
});

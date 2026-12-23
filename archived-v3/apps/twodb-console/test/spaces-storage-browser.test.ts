import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { cleanupTestWorkDir } from "./test-utils.js";

const enabled = process.env.TWODB_BROWSER_TEST === "true";
const executablePath = process.env.CHROMIUM_PATH;

/**
 * Real Chromium against a temporary console (dev auth, real Postgres + RustFS, built webapp).
 * Covers the Spaces page (create / rename / delete / references) and the Storage browser
 * (workspace root, folder navigation, upload / download / delete, superadmin bucket root).
 */
describe("Spaces + Storage browser in Chromium", { skip: !enabled }, () => {
  it("manages Spaces and browses, uploads and deletes objects", { timeout: 120_000 }, async () => {
    assert.ok(executablePath, "Set CHROMIUM_PATH to a local Chromium executable");
    const root = path.resolve(import.meta.dirname, "../../..");
    const consoleDir = path.join(root, "apps/twodb-console");
    const workDir = await fs.mkdtemp("/tmp/twodb-console-ui-test-");
    const bucket = `twodb-ui-test-${process.pid}`;
    const s3 = new S3Client({
      endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9000",
      region: process.env.S3_REGION ?? "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "twodb", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret" },
    });
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: "workspace/other-workspace/secret.txt", Body: "theirs" })).catch(async () => {
      const { CreateBucketCommand } = await import("@aws-sdk/client-s3");
      await s3.send(new CreateBucketCommand({ Bucket: bucket }));
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: "workspace/other-workspace/secret.txt", Body: "theirs" }));
    });
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: "paintress/brand/logo.svg", Body: "<svg/>", ContentType: "image/svg+xml" }));

    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") return reject(new Error("No test port"));
        server.close(() => resolve(address.port));
      });
    });
    let child: ChildProcess | undefined;
    let browser: Browser | undefined;
    const logs: string[] = [];
    try {
      child = spawn(path.join(consoleDir, "node_modules/.bin/tsx"), [path.join(consoleDir, "src/index.ts")], {
        cwd: consoleDir,
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `ui-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "false",
          PRE_INSTALL_PLUGIN: path.join(root, "plugins/demo"),
          PLUGIN_WATCH_LOCAL: "false",
          S3_BUCKET: bucket,
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      const capture = (chunk: Buffer) => logs.push(String(chunk));
      child.stdout?.on("data", capture);
      child.stderr?.on("data", capture);
      for (let attempt = 0; attempt < 150; attempt++) {
        try {
          if ((await fetch(`http://localhost:${port}/healthz`)).ok) break;
        } catch {
          /* starting */
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      // Real WebAuthn through a CDP virtual authenticator: this console is fresh, so the first user registers a passkey.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true },
      });
      await page.goto(`http://localhost:${port}/`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "First time? Register a passkey" }).click();
      await page.locator("input[type=email]").fill("ui-admin@example.com");
      await page.getByRole("button", { name: "Create first passkey" }).click();
      await page.locator('nav[data-slot="icon-rail"]').waitFor({ timeout: 20_000 });
      const session = (await page.evaluate(async () => (await fetch("/api/session")).json())) as { workspaces: { workspace_id: string }[] };
      const workspaceId = session.workspaces[0].workspace_id;
      // API calls from the test itself reuse the browser's session cookie.
      const api = async (pathname: string, init: { method?: string; body?: unknown } = {}) => {
        const response = await page.evaluate(
          async ([path, method, body]) => {
            const r = await fetch(path, {
              method,
              credentials: "include",
              headers: body ? { "content-type": "application/json" } : undefined,
              body: body ? JSON.stringify(body) : undefined,
            });
            return { status: r.status, text: await r.text() };
          },
          [pathname, init.method ?? "GET", init.body ?? null] as const,
        );
        return { status: response.status, body: JSON.parse(response.text) };
      };

      // --- Spaces ---------------------------------------------------------------------------------------
      await page.goto(`http://localhost:${port}/spaces`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Spaces", exact: true }).waitFor();
      const rail = page.locator('nav[data-slot="icon-rail"]');
      await rail.getByRole("button", { name: "Spaces", exact: true }).waitFor();
      assert.equal(await rail.getByRole("button", { name: "Spaces", exact: true }).getAttribute("aria-current"), "page");
      await page.getByRole("cell", { name: "default", exact: false }).first().waitFor();
      assert.equal(await page.getByText("default", { exact: true }).count(), 1);

      await page.getByRole("button", { name: "New Space", exact: true }).click();
      await page.getByRole("dialog").waitFor();
      await page.getByRole("textbox", { name: "Space name" }).fill("Research");
      await page.getByRole("dialog").getByRole("button", { name: "Create Space", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await page.getByRole("cell", { name: "Research", exact: true }).waitFor();
      assert.equal(await page.getByRole("cell", { name: /Nothing yet/ }).count(), 2);

      // An API key scoped to Research makes it "referenced".
      const listed = await api(`/api/spaces?workspaceId=${workspaceId}`);
      const researchId = listed.body.spaces.find((space: any) => space.name === "Research").id;
      const key = await api(`/api/workspaces/${workspaceId}/api-keys`, { method: "POST", body: { name: "research", spaceIds: [researchId] } });
      assert.equal(key.status, 200);
      await page
        .getByRole("button", { name: "Refresh" })
        .click()
        .catch(() => undefined);
      await page.reload({ waitUntil: "networkidle" });
      await page.getByRole("cell", { name: /1 API key/ }).waitFor();

      // Rename via the row action.
      const researchRow = page.getByRole("row", { name: /Research/ });
      await researchRow.getByRole("button", { name: "Rename" }).click();
      await page.getByRole("dialog").waitFor();
      await page.getByRole("textbox", { name: "Space name" }).fill("Lab");
      await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await page.getByRole("cell", { name: "Lab", exact: true }).waitFor();
      assert.equal(await page.getByRole("cell", { name: "Research", exact: true }).count(), 0);

      // Two-click delete; default has no actions.
      assert.equal(
        await page
          .getByRole("row", { name: /default/ })
          .getByRole("button", { name: "Delete" })
          .count(),
        0,
      );
      await page.getByRole("row", { name: /Lab/ }).getByRole("button", { name: "Delete" }).click();
      await page.getByRole("alert").filter({ hasText: "Delete Lab?" }).waitFor();
      await page.getByRole("alert").getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("cell", { name: "Lab", exact: true }).waitFor({ state: "detached" });
      assert.equal(await page.getByRole("alert").count(), 0);

      // --- Storage: workspace root -----------------------------------------------------------------
      // Seed a workspace-scoped object (plugins only write to S3 on demand, so a fresh workspace is empty).
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `workspace/${workspaceId}/plugin/demo/seed.txt`, Body: "seeded", ContentType: "text/plain" }));
      await page.goto(`http://localhost:${port}/storage`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Storage", exact: true }).waitFor();
      assert.equal(await rail.getByRole("button", { name: "Storage", exact: true }).getAttribute("aria-current"), "page");
      await page.getByRole("cell", { name: "plugin", exact: true }).waitFor();
      assert.equal(await page.getByText("other-workspace", { exact: true }).count(), 0, "other workspaces are not visible in the workspace root");
      await page.getByRole("cell", { name: "plugin", exact: true }).click();
      await page.getByRole("cell", { name: "demo", exact: true }).click();
      assert.match(page.url(), /prefix=plugin%2Fdemo%2F/);
      await page.getByRole("cell", { name: "seed.txt", exact: true }).waitFor();
      await page.getByRole("button", { name: "plugin", exact: true }).click();
      assert.match(page.url(), /prefix=plugin%2F$/);
      await page.goBack();
      await page.getByRole("cell", { name: "demo", exact: true }).waitFor();
      assert.match(page.url(), /prefix=plugin%2Fdemo%2F/);

      // Upload two files; both appear, sorted by S3.
      await page.locator('input[type="file"]').setInputFiles([
        { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello from the console") },
        { name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") },
      ]);
      await page.getByRole("cell", { name: "logo.svg", exact: true }).waitFor({ timeout: 10_000 });
      await page.getByRole("cell", { name: "notes.txt", exact: true }).waitFor();
      assert.equal(await page.getByRole("cell", { name: "22 B", exact: true }).count(), 1);

      // Download streams the bytes.
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download notes.txt" }).click()]);
      assert.equal(await fs.readFile((await download.path())!, "utf8"), "hello from the console");

      // Delete with the inline confirmation.
      await page.getByRole("button", { name: "Delete notes.txt" }).click();
      await page.getByRole("alert").filter({ hasText: "Delete notes.txt?" }).waitFor();
      await page.getByRole("alert").getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("cell", { name: "notes.txt", exact: true }).waitFor({ state: "detached" });
      const remaining = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `workspace/${workspaceId}/plugin/demo/` }));
      assert.deepEqual(remaining.Contents?.map((entry) => entry.Key).sort(), [
        `workspace/${workspaceId}/plugin/demo/logo.svg`,
        `workspace/${workspaceId}/plugin/demo/seed.txt`,
      ]);

      // --- Storage: whole bucket (superadmin) ------------------------------------------------------
      await page.getByRole("radio", { name: "Whole bucket" }).click();
      await page.getByRole("cell", { name: "paintress", exact: true }).waitFor();
      await page.getByRole("cell", { name: "paintress", exact: true }).click();
      await page.getByRole("cell", { name: "brand", exact: true }).click();
      await page.getByRole("cell", { name: "logo.svg", exact: true }).waitFor();
      assert.match(page.url(), /root=bucket/);
      assert.equal(await page.getByText("whole bucket", { exact: true }).count(), 1);

      // Switching back to the workspace resets to its root.
      await page.getByRole("radio", { name: "This workspace" }).click();
      await page.getByRole("cell", { name: "plugin", exact: true }).waitFor();
      assert.equal(await page.getByText("paintress", { exact: true }).count(), 0);

      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      if (child && child.exitCode === null && child.signalCode === null) {
        try {
          if (child.pid) process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
        await once(child, "close");
      }
      const remaining = await s3.send(new ListObjectsV2Command({ Bucket: bucket })).catch(() => ({ Contents: [] }));
      for (const entry of remaining.Contents ?? []) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: entry.Key! })).catch(() => undefined);
      await cleanupTestWorkDir(workDir);
    }
  });
});

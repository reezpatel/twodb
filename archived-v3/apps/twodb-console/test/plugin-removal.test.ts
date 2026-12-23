import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import type { ConsoleDb } from "../src/db/schema.js";
import { cleanupTestWorkDir } from "./test-utils.js";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Removal stops the worker and hides it without destroying its durable state. */
describe("plugin removal", { skip: process.env.TWODB_INTEGRATION !== "true" }, () => {
  it("removes a running plugin and preserves its data and secrets for reinstall", { timeout: 90_000 }, async (t) => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const consoleDir = path.join(root, "apps/twodb-console");
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-remove-plugin-"));
    const fixture = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-remove-fixture-"));
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") return reject(new Error("No test port"));
        server.close(() => resolve(address.port));
      });
    });
    const authSecret = `remove-plugin-test-${crypto.randomUUID()}`;
    let child: ChildProcess | undefined;
    let logs = "";
    t.after(async () => {
      if (child) {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            if (child.pid) process.kill(-child.pid, "SIGTERM");
          } catch {
            child.kill("SIGTERM");
          }
        }
        await Promise.race([once(child, "close"), delay(7000)]);
      }
      await cleanupTestWorkDir(workDir);
      await fs.rm(fixture, { recursive: true, force: true });
    });

    await fs.writeFile(
      path.join(fixture, "plugin.json"),
      JSON.stringify({
        manifestVersion: 1,
        id: "remove-worker",
        name: "Remove worker",
        version: "1.0.0",
        trust: "internal",
        protocol: { major: 1, entry: "./server.js" },
        resources: { database: false, objectStorage: false, filesystem: "private" },
        permissions: { mode: "allow-all-internal", requests: [], publishes: [], subscribes: [] },
        delegations: [],
        ui: { route: "/remove-worker", entry: "./ui.js" },
        rpc: ["state.get", "state.set", "secret.set", "secret.get"].map((method) => ({ method, description: method })),
      }),
    );
    await fs.writeFile(path.join(fixture, "ui.js"), "export default {};\n");
    // Resolve the workspace build tool without requiring a plugin's local node_modules.
    const esbuild = await import(path.join(root, "node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js"));
    await esbuild.build({
      entryPoints: [path.join(import.meta.dirname, "fixtures/remove-worker-source.mjs")],
      outfile: path.join(fixture, "server.js"),
      bundle: true,
      packages: "bundle",
      platform: "node",
      format: "esm",
      target: "node22",
      banner: { js: "import { createRequire as __removeRequire } from 'node:module'; const require = __removeRequire(import.meta.url);" },
    });

    const launch = async () => {
      const spawned = spawn(path.join(consoleDir, "node_modules/.bin/tsx"), [path.join(consoleDir, "src/index.ts")], {
        cwd: consoleDir,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          WORK_DIR: workDir,
          DOMAIN: "localhost",
          PORT: String(port),
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: "",
          AUTH_SECRET: authSecret,
        },
      });
      child = spawned;
      spawned.stdout!.on("data", (chunk) => (logs += chunk));
      spawned.stderr!.on("data", (chunk) => (logs += chunk));
      for (let attempt = 0; attempt < 150; attempt++) {
        try {
          if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return;
        } catch {
          /* starting */
        }
        await delay(100);
      }
      throw new Error(`Console failed to start: ${logs}`);
    };
    const request = async (method: "GET" | "POST" | "DELETE", url: string, body?: unknown, token?: string) => {
      const response = await fetch(`http://127.0.0.1:${port}${url}`, {
        method,
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let responseBody: any = text;
      try {
        responseBody = JSON.parse(text);
      } catch {
        /* asset responses are not JSON */
      }
      return { status: response.status, body: responseBody };
    };
    const admin = (method: "GET" | "POST" | "DELETE", url: string, token: string, body?: unknown) => request(method, url, body, token);
    const invoke = (token: string, workspaceId: string, method: string) =>
      request("POST", `/api/plugins/remove-worker/${method}`, { workspaceId, spaceIds: [], payload: {} }, token);

    await launch();
    const identity = (await request("POST", "/api/dev/bootstrap")).body;
    const token = identity.accessToken;
    const installed = await admin("POST", "/api/admin/plugins/install", token, { source: fixture, trust: "internal" });
    assert.equal(installed.status, 200, installed.body);
    assert.equal((await invoke(token, identity.workspaceId, "state.set")).status, 200);
    assert.equal((await invoke(token, identity.workspaceId, "secret.set")).status, 200);
    assert.equal((await admin("GET", "/plugin-assets/remove-worker/ui.js", token)).status, 200);

    const removed = await admin("DELETE", "/api/admin/plugins/remove-worker", token);
    assert.equal(removed.status, 200, removed.body);
    assert.deepEqual(removed.body, { ok: true });
    assert.equal(
      (await admin("GET", "/api/plugins", token)).body.plugins.some((plugin: any) => plugin.id === "remove-worker"),
      false,
    );
    assert.equal((await admin("GET", "/api/admin/plugins/remove-worker", token)).status, 404);
    assert.equal((await admin("DELETE", "/api/admin/plugins/remove-worker", token)).status, 404);
    assert.equal((await admin("GET", "/plugin-assets/remove-worker/ui.js", token)).status, 404);
    assert.equal((await invoke(token, identity.workspaceId, "state.get")).status, 503);
    assert.equal(await fs.readFile(path.join(workDir, "plugins/remove-worker/data/state.txt"), "utf8"), "updated");

    const inspect = async () => {
      const db = createSqliteDb<ConsoleDb>({ file: path.join(workDir, "console/control-plane.sqlite") });
      const state = await db.selectFrom("installed_plugin").selectAll().where("id", "=", "remove-worker").executeTakeFirstOrThrow();
      const secret = await db
        .selectFrom("plugin_secret")
        .selectAll()
        .where("plugin_id", "=", "remove-worker")
        .where("name", "=", "remove-test")
        .executeTakeFirst();
      const releases = await db.selectFrom("plugin_release").selectAll().where("plugin_id", "=", "remove-worker").execute();
      const audit = await db.selectFrom("audit_event").selectAll().where("action", "=", "plugin.uninstalled").executeTakeFirstOrThrow();
      await db.destroy();
      return { state, secret, releases, audit };
    };
    const saved = await inspect();
    assert.equal(saved.state.status, "uninstalled");
    assert.equal(saved.state.desired_state, "stopped");
    assert.ok(saved.secret, "the encrypted plugin secret is retained");
    assert.equal(saved.releases.length, 1, "release history is retained");
    assert.equal(JSON.parse(saved.audit.metadata_json).actorUserId, identity.userId);
    assert.equal((await admin("GET", "/api/admin/plugins/upgrades", token)).body.upgrades.length, 0);

    // Rebuilding the console must not turn an explicitly removed plugin back on.
    const first = child!;
    process.kill(-first.pid!, "SIGTERM");
    await once(first, "close");
    await launch();
    const restartedIdentity = (await request("POST", "/api/dev/bootstrap")).body;
    const restartedToken = restartedIdentity.accessToken;
    assert.equal(
      (await admin("GET", "/api/plugins", restartedToken)).body.plugins.some((plugin: any) => plugin.id === "remove-worker"),
      false,
    );
    assert.equal((await invoke(restartedToken, identity.workspaceId, "state.get")).status, 503, logs);

    // The identical source is not AlreadyInstalled: a new generation reuses the retained state.
    const reinstalled = await admin("POST", "/api/admin/plugins/install", restartedToken, { source: fixture, trust: "internal" });
    assert.equal(reinstalled.status, 200, reinstalled.body);
    assert.equal(reinstalled.body.generation, 2);
    assert.equal((await invoke(restartedToken, identity.workspaceId, "state.get")).body.value, "updated");
    assert.equal((await invoke(restartedToken, identity.workspaceId, "secret.get")).body.value, "still-secret");
  });
});

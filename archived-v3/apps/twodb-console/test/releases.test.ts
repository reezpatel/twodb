import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as net from "node:net";
import { createSqliteDb } from "@twodb/core-data/db";
import type { ConsoleDb } from "../src/db/schema.js";
import { removeArtifact } from "../src/artifacts/integrity.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("release upgrades, rollback and external sandbox", { skip: !enabled }, () => {
  it("preserves active releases, recovers from failure, sandboxes external workers and persists quarantine", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const consoleDir = path.join(root, "apps/twodb-console");
    const workDir = await fs.mkdtemp("/tmp/twodb-release-test-");
    const fixtures = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-release-fixture-"));
    const esbuild = await import(path.join(root, "plugins/demo/node_modules/esbuild/lib/main.js"));
    const source = path.join(import.meta.dirname, "fixtures/release-worker/source.mjs");
    let child: ChildProcess | undefined;
    let logs = "";
    let port = 0;

    const makeRelease = async (version: string, external = false) => {
      const directory = path.join(fixtures, `${external ? "external" : "release"}-${version}`);
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(
        path.join(directory, "plugin.json"),
        JSON.stringify({
          manifestVersion: 1,
          id: external ? "external-probe" : "release-worker",
          name: "Release worker",
          version,
          trust: external ? "external" : "internal",
          protocol: { major: 1, entry: "./server.js" },
          resources: { database: false, objectStorage: false, filesystem: "private" },
          permissions: { mode: "declared", requests: [], publishes: [], subscribes: [] },
          delegations: [],
        }),
      );
      await esbuild.build({
        entryPoints: [source],
        outfile: path.join(directory, "server.js"),
        bundle: true,
        packages: "bundle",
        platform: "node",
        format: "esm",
        target: "node22",
        banner: { js: "import { createRequire as __releaseRequire } from 'node:module'; const require = __releaseRequire(import.meta.url);" },
      });
      return directory;
    };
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
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
        },
      });
      child = spawned;
      spawned.stdout!.on("data", (chunk) => {
        logs += chunk;
      });
      spawned.stderr!.on("data", (chunk) => {
        logs += chunk;
      });
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          if ((await fetch(`http://localhost:${port}/healthz`)).ok) return;
        } catch {}
        await delay(100);
      }
      throw new Error(`Console failed to start: ${logs}`);
    };
    const stop = async () => {
      if (!child) return;
      if (child.exitCode === null && child.signalCode === null) {
        try {
          if (child.pid) process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
      }
      await Promise.race([once(child, "close"), delay(7000)]);
    };
    const call = async (pathname: string, token?: string, body?: unknown, method?: string) => {
      const response = await fetch(`http://localhost:${port}${pathname}`, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: (await response.json()) as any };
    };
    const state = async (id: string) => {
      const db = createSqliteDb<ConsoleDb>({ file: path.join(workDir, "console/control-plane.sqlite") });
      const row = await db.selectFrom("installed_plugin").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
      await db.destroy();
      return row;
    };
    const waitState = async (id: string, predicate: (row: any) => boolean) => {
      for (let attempt = 0; attempt < 150; attempt++) {
        if (predicate(await state(id))) return;
        await delay(50);
      }
      throw new Error(`State not reached for ${id}: ${JSON.stringify(await state(id))}`);
    };
    try {
      port = await new Promise<number>((resolve, reject) => {
        const server = net.createServer();
        server.listen(0, "127.0.0.1", () => {
          const address = server.address() as net.AddressInfo;
          server.close(() => resolve(address.port));
        });
        server.once("error", reject);
      });
      await launch();
      const identity = (await call("/api/dev/bootstrap", undefined, undefined, "POST")).body;
      const token = identity.accessToken;
      const install = (source: string, trust = "internal") => call("/api/admin/plugins/install", token, { source, trust });
      const invoke = (id: string, method: string) =>
        call(`/api/plugins/${id}/${method}`, token, { workspaceId: identity.workspaceId, spaceIds: [], payload: {} });
      const version = async () => {
        const response = await invoke("release-worker", "version.get");
        assert.equal(response.status, 200, JSON.stringify(response));
        return response.body.value.version;
      };

      assert.equal((await install(await makeRelease("1.0.0"))).status, 200, logs);
      assert.equal(await version(), "1.0.0");
      assert.equal((await call("/api/admin/plugins/release-worker/stop", token, {})).status, 200);
      await stop();
      await launch();
      const restoredStopped = await state("release-worker");
      assert.equal(restoredStopped.status, "stopped", `an explicit Stop survives a console restart: ${JSON.stringify(restoredStopped)}`);
      assert.equal((await call("/api/admin/plugins/release-worker/start", token, {})).status, 200);
      assert.equal(await version(), "1.0.0");
      const broken = path.join(fixtures, "broken");
      await fs.mkdir(broken);
      await fs.writeFile(
        path.join(broken, "plugin.json"),
        JSON.stringify({
          manifestVersion: 1,
          id: "release-worker",
          name: "Broken",
          version: "1.1.0",
          trust: "internal",
          protocol: { major: 1, entry: "./server.js" },
          resources: { database: false, objectStorage: false, filesystem: "private" },
          permissions: { mode: "declared", requests: [], publishes: [], subscribes: [] },
          delegations: [],
        }),
      );
      await fs.writeFile(path.join(broken, "server.js"), "process.exit(17);\n");
      assert.equal((await install(broken)).status, 422);
      assert.equal(await version(), "1.0.0");
      assert.equal((await state("release-worker")).version, "1.0.0");

      assert.equal((await install(await makeRelease("2.0.0"))).status, 200, logs);
      assert.equal(await version(), "2.0.0");
      assert.equal((await call("/api/admin/plugins/release-worker/stop", token, {})).status, 200);
      assert.equal((await call("/api/admin/plugins/release-worker/stop", token, {})).status, 200, "stop is idempotent");
      assert.equal((await state("release-worker")).status, "stopped");
      assert.equal((await invoke("release-worker", "version.get")).status, 503);
      assert.equal((await call("/api/admin/plugins/release-worker/start", token, {})).status, 200);
      assert.equal((await call("/api/admin/plugins/release-worker/start", token, {})).status, 200, "start is idempotent");
      assert.equal(await version(), "2.0.0");
      const releases = await call("/api/admin/plugins/release-worker/releases", token);
      assert.equal(releases.status, 200);
      assert.ok(releases.body.releases.length >= 2);
      assert.equal(releases.body.releases.filter((release: any) => release.status === "active" && release.version === "2.0.0").length, 1);
      assert.equal((await call("/api/admin/plugins/release-worker/rollback", token, {})).status, 200);
      assert.equal(await version(), "1.0.0");

      assert.equal((await install(await makeRelease("1.0.0", true), "external")).status, 200, logs);
      const info = await invoke("external-probe", "process.info");
      assert.equal(info.status, 200, JSON.stringify(info));
      assert.equal(info.body.value.cwd, "/");
      const probe = await invoke("external-probe", "sandbox.probe");
      assert.deepEqual(probe.body.value, { hostReadDenied: true, networkDenied: true });

      let quarantined = false;
      for (let attempt = 0; attempt < 8 && !quarantined; attempt++) {
        await waitState("release-worker", (row) => row.status === "active");
        const previousCount = (await state("release-worker")).restart_count;
        await invoke("release-worker", "test.crash");
        await waitState("release-worker", (row) => row.status === "quarantined" || row.restart_count > previousCount);
        quarantined = (await state("release-worker")).status === "quarantined";
      }
      assert.equal(quarantined, true, logs);
      const before = await state("release-worker");
      assert.ok(before.restart_count >= 5);
      await stop();
      await launch();
      const persisted = await state("release-worker");
      assert.equal(persisted.status, "quarantined");
      assert.equal(persisted.restart_count, before.restart_count);
      assert.equal((await call("/api/admin/plugins/release-worker/restart", token, {})).status, 200);
      assert.equal(await version(), "1.0.0");
    } finally {
      await stop();
      for (const entry of await fs.readdir(path.join(workDir, "artifacts")).catch(() => [])) await removeArtifact(path.join(workDir, "artifacts", entry));
      await fs.rm(workDir, { recursive: true, force: true });
      await fs.rm(fixtures, { recursive: true, force: true });
    }
  });
});

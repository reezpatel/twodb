import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { createSqliteDb } from "@twodb/core-data/db";
import { Effect, ConfigProvider } from "effect";
import { buildConsoleServer } from "../src/runtime/server.js";
import { createConsoleAuth, migrateConsoleAuth } from "../src/identity/auth.js";
import { seedLocalIdentity } from "../src/identity/seed.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/store.js";
import type { ConsoleDatabase, ConsoleDb } from "../src/db/schema.js";
import type { ConsoleConfig } from "../src/config.js";
import { availablePackageVersion, isNewerPackageVersion, npmPackageRegistry, upgradeableSource } from "../src/artifacts/registry.js";
import { immutablePackageSource, listPackageUpgrades, upgradePackages } from "../src/installer/upgrades.js";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-package-upgrades-"));
  const db = createSqliteDb<ConsoleDb>({ file: path.join(directory, "console.sqlite") });
  await migrate(db);
  t.after(async () => {
    await db.destroy();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const add = async (id: string, source: string, version = "1.0.0", trust: "internal" | "external" = "internal") => {
    const timestamp = new Date().toISOString();
    await db
      .insertInto("installed_plugin")
      .values({
        id,
        installation_id: id,
        name: id,
        version,
        source,
        artifact_digest: "test",
        trust,
        manifest_json: "{}",
        permissions_json: "{}",
        status: "active",
        desired_state: "running",
        desired_version: version,
        previous_version: null,
        active_generation: 1,
        pg_role: null,
        pg_schema: null,
        pg_connection_string: null,
        data_key: null,
        created_at: timestamp,
        updated_at: timestamp,
        artifact_root: null,
        signature_key_id: null,
        provenance_json: null,
        restart_count: 0,
        last_exit_code: null,
        last_exit_signal: null,
        last_started_at: null,
      })
      .execute();
  };
  return { db: db as ConsoleDatabase, add };
}

const config = { plugins: { npmRegistry: "https://registry.example.test" } } as ConsoleConfig;
const registry = () => npmPackageRegistry(config);

describe("package upgrade discovery", () => {
  it("normalizes supported registry sources and excludes local/GitHub-pinned packages", () => {
    assert.deepEqual(upgradeableSource("npm:@twodb/plugin-decode"), {
      source: "npm:@twodb/plugin-decode@latest",
      kind: "npm",
      packageName: "@twodb/plugin-decode",
    });
    assert.equal(upgradeableSource("npm:example@1.2.3")?.packageName, "example");
    assert.equal(upgradeableSource("oci:ghcr.io/owner/plugin-decode:latest")?.kind, "oci");
    assert.equal(upgradeableSource("github:owner/repo@0123456789012345678901234567890123456789"), null);
    assert.equal(upgradeableSource("/srv/plugins/decode"), null);
    assert.equal(immutablePackageSource("npm:@twodb/plugin-decode", "1.2.3"), "npm:@twodb/plugin-decode@1.2.3");
    assert.equal(immutablePackageSource("oci:ghcr.io/owner/plugin-decode", "1.2.3"), "oci:ghcr.io/owner/plugin-decode:1.2.3");
    assert.equal(immutablePackageSource("oci:ghcr.io/owner/plugin-decode:1.0.0", "1.2.3"), "oci:ghcr.io/owner/plugin-decode:1.2.3");
    assert.equal(isNewerPackageVersion("1.0.0", "1.0.1"), true);
    assert.equal(isNewerPackageVersion("1.0.1", "1.0.0"), false);
    assert.equal(isNewerPackageVersion("not-semver", "1.0.1"), false);
  });

  it("reads npm latest without leaking credentials to the browser", async (t) => {
    const urls: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      urls.push(String(input));
      return Response.json({ "dist-tags": { latest: "1.2.3" }, versions: { "1.2.3": {} } });
    });
    assert.equal(await availablePackageVersion("npm:@twodb/plugin-decode", registry()), "1.2.3");
    assert.deepEqual(urls, ["https://registry.example.test/@twodb%2fplugin-decode"]);
  });

  it("falls back to the newest stable GHCR semver tag for existing unlabelled images", async (t) => {
    const imageConfig = JSON.stringify({ architecture: "amd64", config: { Labels: {} }, os: "linux" });
    const digest = createHash("sha256").update(imageConfig).digest("hex");
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://ghcr.io/token?")) return Response.json({ token: "pull-token" });
      if (url.endsWith("/manifests/latest")) return Response.json({ schemaVersion: 2, config: { digest: `sha256:${digest}` } });
      if (url.endsWith(`/blobs/sha256:${digest}`)) return new Response(imageConfig);
      assert.equal(url, "https://ghcr.io/v2/owner/plugin-decode/tags/list?n=1000");
      return Response.json({ name: "owner/plugin-decode", tags: ["latest", "1.0.9", "1.0.10", "2.0.0-rc.1", "nightly"] });
    });
    assert.equal(await availablePackageVersion("oci:ghcr.io/owner/plugin-decode", registry()), "1.0.10");
    assert.equal(await availablePackageVersion("oci:ghcr.io/owner/plugin-decode:1.0.0", registry()), "1.0.10");
    assert.equal(await availablePackageVersion("oci:ghcr.io/owner/plugin-decode:1.0.10", registry()), "1.0.10");
  });

  it("uses the version label on the actual latest GHCR image, without reading its package layer", async (t) => {
    const imageConfig = JSON.stringify({ architecture: "amd64", config: { Labels: { "org.opencontainers.image.version": "1.2.3" } }, os: "linux" });
    const digest = createHash("sha256").update(imageConfig).digest("hex");
    const urls: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      if (url.startsWith("https://ghcr.io/token?")) return Response.json({ token: "pull-token" });
      if (url.endsWith("/manifests/latest")) return Response.json({ schemaVersion: 2, config: { digest: `sha256:${digest}` } });
      if (url.endsWith(`/blobs/sha256:${digest}`)) return new Response(imageConfig);
      throw new Error(`Unexpected registry request: ${url}`);
    });
    assert.equal(await availablePackageVersion("oci:ghcr.io/owner/plugin-decode", registry()), "1.2.3");
    assert.equal(
      urls.some((url) => url.includes("/tags/list")),
      false,
    );
    assert.equal(
      urls.some((url) => url.includes("/layers/")),
      false,
    );
  });

  it("lists only actual upgrades and keeps individual registry errors separate", async (t) => {
    const { db, add } = await fixture(t);
    await add("current", "npm:current@latest", "1.2.0");
    await add("decode", "npm:decode@latest");
    await add("downgrade", "npm:downgrade@latest", "2.0.0");
    await add("local", "/plugins/local");
    await add("unavailable", "npm:unavailable@latest");
    await add("removed", "npm:removed@latest");
    await db.updateTable("installed_plugin").set({ status: "uninstalled", desired_state: "stopped" }).where("id", "=", "removed").execute();
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      const name = String(input).split("/").pop()!;
      if (name === "unavailable") return Response.json({ error: "missing" }, { status: 404 });
      const version = name === "decode" ? "1.1.0" : name === "current" ? "1.2.0" : "1.1.0";
      return Response.json({ "dist-tags": { latest: version }, versions: { [version]: {} } });
    });
    const result = await listPackageUpgrades(db, config, registry());
    assert.deepEqual(
      result.upgrades.map((item) => ({ id: item.id, current: item.currentVersion, available: item.availableVersion })),
      [{ id: "decode", current: "1.0.0", available: "1.1.0" }],
    );
    assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0]!.id, "unavailable");
    assert.equal(
      result.upgrades.some((item) => item.id === "removed"),
      false,
      "removed plugins are not offered for upgrade",
    );
  });
});

describe("bulk package upgrades", () => {
  it("upgrades sequentially, preserves trust, and continues after an individual failure", async (t) => {
    const { db, add } = await fixture(t);
    await add("first", "npm:first@latest");
    await add("second", "oci:ghcr.io/owner/second", "1.0.0", "external");
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://ghcr.io/token?")) return Response.json({ token: "pull-token" });
      if (url.includes("/tags/list")) return Response.json({ tags: ["latest", "1.1.0"] });
      return Response.json({ "dist-tags": { latest: "1.1.0" }, versions: { "1.1.0": {} } });
    });
    const calls: Array<{ source: string; trust?: string }> = [];
    let active = 0;
    const batch = await upgradePackages(
      db,
      config,
      async (source, trust) => {
        assert.equal(active++, 0, "another install must not start before the previous one finishes");
        calls.push({ source, trust });
        if (source.startsWith("npm:first")) {
          active--;
          throw new Error("new worker failed readiness");
        }
        const id = source.includes("second") ? "second" : "first";
        await new Promise((resolve) => setTimeout(resolve, 5));
        active--;
        return { plugin: { id, version: "1.1.0" }, generation: 2, digest: "new" };
      },
      registry(),
    );
    assert.deepEqual(calls, [
      { source: "npm:first@1.1.0", trust: "internal" },
      { source: "oci:ghcr.io/owner/second:1.1.0", trust: "external" },
    ]);
    assert.equal(batch.succeeded, 1);
    assert.equal(batch.failed, 1);
    assert.equal(batch.results[0]!.message, "new worker failed readiness");
    assert.equal(batch.results[1]!.status, "upgraded");
  });

  it("refuses to install a package that changed since its check", async (t) => {
    const { db, add } = await fixture(t);
    await add("decode", "npm:decode@latest");
    t.mock.method(globalThis, "fetch", async () => {
      await db.updateTable("installed_plugin").set({ version: "1.0.1" }).where("id", "=", "decode").execute();
      return Response.json({ "dist-tags": { latest: "1.1.0" }, versions: { "1.1.0": {} } });
    });
    let installs = 0;
    const batch = await upgradePackages(
      db,
      config,
      async () => {
        installs++;
        return { plugin: { id: "decode", version: "1.2.0" }, generation: 2, digest: "new" };
      },
      registry(),
    );
    assert.equal(installs, 0);
    assert.equal(batch.failed, 1);
    assert.match(batch.results[0]!.message!, /changed after this check/);
  });
});

describe("package upgrade admin routes", () => {
  it("protects discovery and bulk installation, rejects overlapping batches, and audits the result", async (t) => {
    const { db, add } = await fixture(t);
    await add("decode", "npm:decode@latest");
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-upgrade-route-work-"));
    t.after(async () => fs.rm(directory, { recursive: true, force: true }));
    const cfg = await Effect.runPromise(
      loadConfig.pipe(
        Effect.withConfigProvider(
          ConfigProvider.fromMap(
            new Map(
              Object.entries({
                WORK_DIR: directory,
                NPM_REGISTRY: config.plugins.npmRegistry,
                AUTH_SECRET: `package-upgrade-route-test-${crypto.randomUUID()}`,
              }),
            ),
          ),
        ),
      ),
    );
    t.mock.method(globalThis, "fetch", async () => Response.json({ "dist-tags": { latest: "1.1.0" }, versions: { "1.1.0": {} } }));
    await migrateConsoleAuth(db, cfg);
    const identity = await seedLocalIdentity(db);
    const auth = createConsoleAuth(db, cfg);
    const authContext = await auth.$context;
    const adminSession = await authContext.internalAdapter.createSession(identity.userId, false, { expiresAt: new Date(Date.now() + 60_000) });
    const { app, processes } = await buildConsoleServer(cfg, db);
    const { getMigrations } = await import("better-auth/db/migration");
    await (await getMigrations(auth.options)).runMigrations();
    t.after(async () => app.close());
    const headers = { authorization: `Bearer ${adminSession.token}` };
    let beginInstall!: () => void;
    let finishInstall!: () => void;
    const installing = new Promise<void>((resolve) => (beginInstall = resolve));
    const release = new Promise<void>((resolve) => (finishInstall = resolve));
    const install = t.mock.method(processes, "install", async (source: string) => {
      assert.equal(source, "npm:decode@1.1.0");
      beginInstall();
      await release;
      return { plugin: { id: "decode", version: "1.1.0" }, generation: 2, digest: "new" } as any;
    });
    assert.equal((await app.inject({ method: "GET", url: "/api/admin/plugins/upgrades" })).statusCode, 401);
    const listed = await app.inject({ method: "GET", url: "/api/admin/plugins/upgrades", headers });
    assert.equal(listed.statusCode, 200, listed.body);
    assert.equal(listed.json().upgrades[0].availableVersion, "1.1.0");
    await db.updateTable("console_user").set({ is_superadmin: 0 }).where("id", "=", identity.userId).execute();
    assert.equal((await app.inject({ method: "GET", url: "/api/admin/plugins/upgrades", headers })).statusCode, 403);
    assert.equal((await app.inject({ method: "POST", url: "/api/admin/plugins/upgrades", headers })).statusCode, 403);
    await db.updateTable("console_user").set({ is_superadmin: 1 }).where("id", "=", identity.userId).execute();
    const first = app.inject({ method: "POST", url: "/api/admin/plugins/upgrades", headers });
    await installing;
    const second = await app.inject({ method: "POST", url: "/api/admin/plugins/upgrades", headers });
    finishInstall();
    const completed = await first;
    assert.equal(second.statusCode, 409, second.body);
    assert.equal(second.json().error, "upgrade_in_progress");
    assert.equal(completed.statusCode, 200, completed.body);
    assert.equal(completed.json().succeeded, 1);
    assert.equal(install.mock.callCount(), 1);
    const audit = await db.selectFrom("audit_event").selectAll().where("action", "=", "plugin.upgrade_all").executeTakeFirstOrThrow();
    assert.equal(audit.actor_user_id, identity.userId);
    assert.equal(JSON.parse(audit.metadata_json).results[0].version, "1.1.0");
  });

  it("requires a plugin administrator and reports unknown or already removed plugins", async (t) => {
    const { db, add } = await fixture(t);
    await add("demo", "npm:demo@latest");
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-remove-route-work-"));
    t.after(async () => fs.rm(directory, { recursive: true, force: true }));
    const cfg = await Effect.runPromise(
      loadConfig.pipe(
        Effect.withConfigProvider(
          ConfigProvider.fromMap(new Map(Object.entries({ WORK_DIR: directory, AUTH_SECRET: `remove-route-test-${crypto.randomUUID()}` }))),
        ),
      ),
    );
    await migrateConsoleAuth(db, cfg);
    const identity = await seedLocalIdentity(db);
    const auth = createConsoleAuth(db, cfg);
    const context = await auth.$context;
    const session = await context.internalAdapter.createSession(identity.userId, false, { expiresAt: new Date(Date.now() + 60_000) });
    const { app, processes } = await buildConsoleServer(cfg, db);
    t.after(async () => app.close());
    const remove = t.mock.method(processes, "remove", async () => ({ status: "uninstalled", alreadyRemoved: false }));
    const headers = { authorization: `Bearer ${session.token}` };
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/plugins/demo" })).statusCode, 401);
    await db.updateTable("console_user").set({ is_superadmin: 0 }).where("id", "=", identity.userId).execute();
    await db.updateTable("workspace_member").set({ role: "member" }).where("user_id", "=", identity.userId).execute();
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/plugins/demo", headers })).statusCode, 403);
    assert.equal(remove.mock.callCount(), 0);
    await db.updateTable("console_user").set({ is_superadmin: 1 }).where("id", "=", identity.userId).execute();
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/plugins/not-installed", headers })).statusCode, 404);
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/plugins/demo", headers })).statusCode, 200);
    assert.equal(remove.mock.calls[0]!.arguments[0], "demo");
    assert.equal(remove.mock.calls[0]!.arguments[1], identity.userId);
    await db.updateTable("installed_plugin").set({ status: "uninstalled" }).where("id", "=", "demo").execute();
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/plugins/demo", headers })).statusCode, 404);
  });
});

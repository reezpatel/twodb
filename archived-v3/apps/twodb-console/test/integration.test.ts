import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import type { ConsoleDb } from "../src/db/schema.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface ConsoleProcess {
  child: ChildProcess;
  port: number;
  logs(): string;
}

describe("console + process-isolated plugin integration", { skip: !enabled }, () => {
  it("persists across console restart and enforces the real bridge boundary", { timeout: 90_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const consoleDir = path.join(root, "apps/twodb-console");
    const workDir = await fs.mkdtemp("/tmp/twodb-console-integration-");
    // Tests must not rotate the real Demo plugin's PostgreSQL role or write to
    // its storage namespace. Package a unique test identity from built assets.
    const demoSource = path.join(workDir, "integration-demo");
    const integrationId = `it-${crypto.randomUUID().replaceAll("-", "").slice(0, 17)}`;
    assert.ok(path.join(workDir, "console", "bridge", `${integrationId}-g1.sock`).length < 108, "integration bridge path must fit the Unix socket limit");
    await fs.mkdir(path.join(demoSource, "dist"), { recursive: true });
    const manifest = JSON.parse(await fs.readFile(path.join(root, "plugins/demo/plugin.json"), "utf8"));
    manifest.id = integrationId;
    manifest.name = "Integration Demo";
    await fs.writeFile(path.join(demoSource, "plugin.json"), JSON.stringify(manifest));
    await fs.copyFile(path.join(root, "plugins/demo/dist/server.js"), path.join(demoSource, "dist/server.js"));
    await fs.copyFile(path.join(root, "plugins/demo/dist/ui.js"), path.join(demoSource, "dist/ui.js"));
    for (const asset of [manifest.ui?.icon].filter(Boolean)) {
      const destination = path.join(demoSource, asset);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.copyFile(path.join(root, "plugins/demo", asset), destination);
    }
    const authSecret = `integration-${crypto.randomUUID()}`;
    const consoles = new Set<ConsoleProcess>();

    const startConsole = async (port: number): Promise<ConsoleProcess> => {
      const child = spawn(path.join(consoleDir, "node_modules/.bin/tsx"), [path.join(consoleDir, "src/index.ts")], {
        cwd: consoleDir,
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: authSecret,
          DOMAIN: "localhost",
          PORT: String(port),
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: demoSource,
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
      const chunks: string[] = [];
      const capture = (chunk: Buffer) => {
        const text = String(chunk);
        chunks.push(text);
        if (chunks.length > 100) chunks.shift();
        if (process.env.TWODB_TEST_LOGS === "true") process.stdout.write(text);
      };
      child.stdout.on("data", capture);
      child.stderr.on("data", capture);
      const running = { child, port, logs: () => chunks.join("") };
      consoles.add(running);
      child.once("close", () => consoles.delete(running));
      return running;
    };

    const stopConsole = async (running: ConsoleProcess) => {
      if (running.child.exitCode !== null || running.child.signalCode !== null) return;
      try {
        if (running.child.pid) process.kill(-running.child.pid, "SIGTERM");
      } catch {
        running.child.kill("SIGTERM");
      }
      const forceKill = setTimeout(() => {
        try {
          if (running.child.pid) process.kill(-running.child.pid, "SIGKILL");
        } catch {
          running.child.kill("SIGKILL");
        }
      }, 7000);
      await once(running.child, "close");
      clearTimeout(forceKill);
    };

    const waitFor = async (running: ConsoleProcess, check: () => Promise<boolean>) => {
      for (let attempt = 0; attempt < 150; attempt++) {
        try {
          if (await check()) return;
        } catch {
          /* wait for startup/recovery */
        }
        if (running.child.exitCode !== null) break;
        await delay(200);
      }
      assert.fail(`Console did not become ready on port ${running.port}:\n${running.logs()}`);
    };

    const request = async (
      running: ConsoleProcess,
      pathname: string,
      options: {
        method?: string;
        token?: string;
        body?: unknown;
      } = {},
    ) => {
      const response = await fetch(`http://localhost:${running.port}${pathname}`, {
        method: options.method ?? (options.body === undefined ? "GET" : "POST"),
        headers: {
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
      const text = await response.text();
      let body: any = text;
      try {
        body = JSON.parse(text);
      } catch {
        /* non-JSON error response */
      }
      return { status: response.status, body };
    };

    const invoke = (running: ConsoleProcess, token: string, workspaceId: string, spaceIds: string[], pluginId: string, method: string, payload: unknown = {}) =>
      request(running, `/api/plugins/${pluginId}/${method}`, {
        token,
        body: { workspaceId, spaceIds, allSpaces: spaceIds.length === 0, payload },
      });

    let first: ConsoleProcess | undefined;
    let second: ConsoleProcess | undefined;
    try {
      // Reserve two distinct loopback ports for this test only.
      const net = await import("node:net");
      const reservePort = () =>
        new Promise<number>((resolve, reject) => {
          const server = net.createServer();
          server.once("error", reject);
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            if (!address || typeof address === "string") return reject(new Error("No test port"));
            const { port } = address;
            server.close(() => resolve(port));
          });
        });
      const firstPort = await reservePort();
      let secondPort = await reservePort();
      while (secondPort === firstPort) secondPort = await reservePort();

      first = await startConsole(firstPort);
      await waitFor(first, async () => (await request(first!, "/healthz")).status === 200);
      const unauthenticated = await request(first, "/api/session");
      assert.equal(unauthenticated.status, 401);

      let identity: any;
      await waitFor(first, async () => {
        const response = await request(first!, "/api/dev/bootstrap", { method: "POST" });
        if (response.status !== 200) return false;
        identity = response.body;
        return Boolean(identity?.accessToken && identity.workspaceId && identity.spaceId);
      });
      const token = identity.accessToken as string;
      const workspaceId = identity.workspaceId as string;
      const spaceId = identity.spaceId as string;

      const pluginDetails = await request(first, `/api/admin/plugins/${integrationId}`, { token });
      assert.equal(pluginDetails.status, 200, JSON.stringify(pluginDetails));
      assert.equal(pluginDetails.body.plugin.description.length > 0, true);
      assert.deepEqual(
        pluginDetails.body.plugin.rpc.map((method: any) => method.method),
        ["notes.list", "notes.create", "notes.attachmentLink", "preferences.get"],
      );
      assert.equal(await request(first, `/api/admin/plugins/${integrationId}`).then((response) => response.status), 401);
      assert.equal(await request(first, "/api/admin/plugins/not-installed", { token }).then((response) => response.status), 404);

      const empty = await invoke(first, token, workspaceId, [], integrationId, "notes.list");
      assert.deepEqual(empty, { status: 200, body: { value: [] } }, first.logs());

      const created = await invoke(first, token, workspaceId, [spaceId], integrationId, "notes.create", {
        title: "Integration note",
        body: "Created over Effect RPC",
        spaceId,
        attachmentText: "attachment payload",
      });
      assert.equal(created.status, 200, JSON.stringify(created));
      assert.equal(created.body.value.title, "Integration note");
      assert.ok(created.body.value.attachmentKey);
      const noteId = created.body.value.id as string;
      const attachmentKey = created.body.value.attachmentKey as string;

      const link = await invoke(first, token, workspaceId, [spaceId], integrationId, "notes.attachmentLink", { key: attachmentKey });
      assert.equal(link.status, 200, JSON.stringify(link));
      assert.equal(link.body.value.method, "GET");
      assert.ok(new URL(link.body.value.url).pathname.endsWith(attachmentKey));
      const attachment = await fetch(link.body.value.url);
      assert.equal(attachment.status, 200);
      assert.equal(await attachment.text(), "attachment payload");

      const preference = await invoke(first, token, workspaceId, [spaceId], integrationId, "preferences.get", { key: "demo.lastspace" });
      assert.equal(preference.status, 200, JSON.stringify(preference));
      assert.equal(preference.body.value.value, spaceId);

      const notifications = await request(first, "/api/notifications", { token });
      assert.equal(notifications.status, 200, JSON.stringify(notifications));
      assert.ok(notifications.body.notifications.some((item: any) => item.title === "Demo note created" && item.body === "Integration note"));

      const fixture = (id: string) => path.join(import.meta.dirname, "fixtures", id);
      for (const id of ["bridge-worker-a", "bridge-worker-b", "bridge-worker-c"]) {
        const installed = await request(first, "/api/admin/plugins/install", { token, body: { source: fixture(id), trust: "internal" } });
        assert.equal(installed.status, 200, `${id}: ${JSON.stringify(installed)}\n${first.logs()}`);
      }

      const unapproved = await invoke(first, token, workspaceId, [spaceId], "bridge-worker-a", "bridge.call", {
        target: "bridge-worker-b",
        method: "bridge.inspect",
      });
      assert.equal(unapproved.status, 503, JSON.stringify(unapproved));
      assert.match(String(unapproved.body.error), /Workspace administrator has not approved this delegation/);
      const grant = await request(first, "/api/admin/delegations", {
        token,
        body: { workspaceId, source: "bridge-worker-a", target: "bridge-worker-b", method: "bridge.inspect" },
      });
      assert.equal(grant.status, 200, JSON.stringify(grant));

      const bridged = await invoke(first, token, workspaceId, [spaceId], "bridge-worker-a", "bridge.call", {
        target: "bridge-worker-b",
        method: "bridge.inspect",
        payload: { from: "worker-a" },
      });
      assert.equal(bridged.status, 200, JSON.stringify(bridged));
      assert.ok(bridged.body.value?.target, `Bridge response must contain target context: ${JSON.stringify(bridged)}`);
      assert.deepEqual(bridged.body.value.target.payload, { from: "worker-a" });
      assert.equal(bridged.body.value.target.actor.userId, identity.userId);
      assert.equal(bridged.body.value.target.actor.workspaceId, workspaceId);
      assert.deepEqual(bridged.body.value.target.actor.spaceFilter, { kind: "selected", ids: [spaceId] });
      assert.equal(bridged.body.value.target.targetPluginId, "bridge-worker-b");
      assert.equal(bridged.body.value.target.invocationId, bridged.body.value.source.invocationId, "bridge must retain the host invocation ID");
      assert.equal(bridged.body.value.target.traceId, bridged.body.value.source.traceId, "bridge must retain the trace ID");
      assert.equal(bridged.body.value.target.actor.authzVersion, "v1");

      const callerDenied = await invoke(first, token, workspaceId, [spaceId], "bridge-worker-c", "bridge.call", { target: "bridge-worker-b" });
      assert.equal(callerDenied.status, 503, JSON.stringify(callerDenied));
      assert.match(String(callerDenied.body.error), /Caller lacks bridge\.invoke/);

      const targetDenied = await invoke(first, token, workspaceId, [spaceId], "bridge-worker-a", "bridge.call", { target: "bridge-worker-c" });
      assert.equal(targetDenied.status, 503, JSON.stringify(targetDenied));
      assert.match(String(targetDenied.body.error), /Target does not allow bridge\.receive/);

      const forged = await invoke(first, token, workspaceId, [spaceId], "bridge-worker-a", "bridge.call", {
        target: "bridge-worker-b",
        method: "bridge.inspect",
        forgeWorkspaceId: "forged-workspace",
      });
      assert.equal(forged.status, 503, JSON.stringify(forged));
      assert.match(String(forged.body.error), /invalid invocation proof/);

      const foreignWorkspace = await invoke(first, token, "forged-workspace", [], integrationId, "notes.list");
      assert.equal(foreignWorkspace.status, 403);
      const foreignSpace = crypto.randomUUID();
      const foreignSpaceAttempt = await invoke(first, token, workspaceId, [], integrationId, "notes.create", {
        title: "Invalid",
        body: "Must not persist",
        spaceId: foreignSpace,
      });
      assert.equal(foreignSpaceAttempt.status, 503, JSON.stringify(foreignSpaceAttempt));
      assert.match(String(foreignSpaceAttempt.body.error), /Space is not a member of the active workspace/);
      const emptySpaceAttachment = await invoke(first, token, workspaceId, ["00000000-0000-0000-0000-000000000000"], integrationId, "notes.attachmentLink", {
        key: attachmentKey,
      });
      assert.equal(emptySpaceAttachment.status, 503, JSON.stringify(emptySpaceAttachment));

      const restartedPlugin = await request(first, `/api/admin/plugins/${integrationId}/restart`, { method: "POST", token });
      assert.equal(restartedPlugin.status, 200, first.logs());
      const afterPluginRestart = await invoke(first, token, workspaceId, [spaceId], integrationId, "notes.list");
      assert.equal(afterPluginRestart.status, 200, JSON.stringify(afterPluginRestart));
      assert.equal(afterPluginRestart.body.value[0].id, noteId);

      await stopConsole(first);
      const persistedDb = createSqliteDb<ConsoleDb>({ file: path.join(workDir, "console/control-plane.sqlite") });
      const installations = await persistedDb
        .selectFrom("installed_plugin")
        .select(["id", "version", "active_generation"])
        .where("id", "=", integrationId)
        .execute();
      await persistedDb.destroy();
      assert.deepEqual(installations, [{ id: integrationId, version: "1.0.0", active_generation: 1 }]);

      // Relaunch with the same work directory and preinstall source, but a new port.
      // Reuse the original bearer session to verify persisted Better Auth state too.
      second = await startConsole(secondPort);
      await waitFor(second, async () => (await request(second!, "/healthz")).status === 200);
      const plugins = await request(second, "/api/plugins", { token });
      assert.equal(plugins.status, 200, JSON.stringify(plugins));
      assert.equal(plugins.body.plugins.filter((plugin: any) => plugin.id === integrationId).length, 1);
      assert.equal(plugins.body.plugins.find((plugin: any) => plugin.id === integrationId).status, "active");
      const afterConsoleRestart = await invoke(second, token, workspaceId, [spaceId], integrationId, "notes.list");
      assert.equal(afterConsoleRestart.status, 200, JSON.stringify(afterConsoleRestart));
      assert.equal(afterConsoleRestart.body.value.length, 1);
      assert.equal(afterConsoleRestart.body.value[0].id, noteId);
      assert.doesNotMatch(second.logs(), /preinstalled demo@/, "an existing preinstall source must not reinstall the plugin");
    } finally {
      if (second) await stopConsole(second);
      if (first) await stopConsole(first);
      await Promise.all([...consoles].map(stopConsole));
      const { removeArtifact } = await import("../src/artifacts/integrity.js");
      for (const entry of await fs.readdir(path.join(workDir, "artifacts")).catch(() => [] as string[]))
        await removeArtifact(path.join(workDir, "artifacts", entry));
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });
});

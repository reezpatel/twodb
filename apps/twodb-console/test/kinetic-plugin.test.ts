import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

describe("Kinetic Effect plugin", { skip: !enabled }, () => {
  it("runs the workflow CRUD → run → durable execution lifecycle against the real runtime", { timeout: 240_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-kinetic-test-");
    // Stage under a unique id: installing the real `kinetic` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/kinetic", "Kinetic (integration)");
    const pluginId = staged.pluginId;
    const port = await freePort();
    let child: ChildProcess | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `kinetic-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged.source,
          PLUGIN_WATCH_LOCAL: "false",
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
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
      const request = async (pathname: string, options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
        const response = await fetch(`http://localhost:${port}${pathname}`, {
          method: options.method ?? (options.body === undefined ? "GET" : "POST"),
          headers: {
            ...(options.body === undefined ? {} : { "content-type": "application/json" }),
            ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
            ...(options.headers ?? {}),
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });
        const text = await response.text();
        let body: any = text;
        try {
          body = JSON.parse(text);
        } catch {
          /* text */
        }
        return { status: response.status, body };
      };
      let identity: any;
      for (let attempt = 0; attempt < 300; attempt++) {
        const response = await request("/api/dev/bootstrap", { method: "POST", body: {} }).catch(() => null);
        if (response?.status === 200) {
          identity = response.body;
          break;
        }
        if (child.exitCode !== null) break;
        await delay(100);
      }
      assert.ok(identity?.accessToken, logs.slice(-12_000));
      const token = identity.accessToken as string;
      const workspaceId = identity.workspaceId as string;
      const spaceId = identity.spaceId as string;
      const raw = (method: string, payload: unknown = {}, spaces: string[] = [spaceId]) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: spaces, allSpaces: spaces.length === 0, payload } });
      const invoke = async (method: string, payload: unknown = {}, spaces?: string[]) => {
        const response = await raw(method, payload, spaces);
        assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
        assert.ok(
          response.body && typeof response.body === "object" && "value" in response.body,
          `${method}: unexpected envelope ${JSON.stringify(response.body)}`,
        );
        return response.body.value;
      };

      // --- create a workflow (trigger → output passthrough), publish, run --------------------------
      const definition = {
        nodes: [
          { id: "t", key: "trigger", name: "Manual trigger", type: "trigger", position: { x: 0, y: 0 }, config: { kind: "manual" } },
          { id: "o", key: "out", name: "Output", type: "output", position: { x: 200, y: 0 }, config: {}, input: "{{ $input.hello }}" },
        ],
        edges: [{ id: "e1", source: "t", target: "o" }],
      };
      const workflow = await invoke("workflows.create", { name: "Echo workflow", spaceId, definition });
      assert.equal(workflow.name, "Echo workflow");
      assert.equal(workflow.draftVersion, 1);
      assert.equal(workflow.publishedVersion, null);
      assert.equal(workflow.definition.nodes.length, 2);

      // invalid definitions are rejected
      const bad = await raw("workflows.create", { name: "Bad", spaceId, definition: { nodes: [], edges: [] } });
      assert.equal(bad.status, 400, `invalid definition must be rejected: ${JSON.stringify(bad.body)}`);

      // --- publish + run; the engine executes trigger → output with mapping resolution ------------------
      const published = await invoke("workflows.publish", { id: workflow.id });
      assert.equal(published.publishedVersion, 1);

      const started = await invoke("workflows.run", { id: workflow.id, input: { hello: "kinetic" } });
      assert.equal(started.status, "queued");
      assert.equal(started.workflowId, workflow.id);

      let execution: any;
      for (let attempt = 0; attempt < 100; attempt++) {
        execution = await invoke("executions.get", { id: started.id });
        if (["succeeded", "failed", "cancelled"].includes(execution.status)) break;
        await delay(200);
      }
      assert.equal(execution.status, "succeeded", `execution did not succeed: ${JSON.stringify(execution)}\n${logs.slice(-6000)}`);
      // The output node passes its resolved input through: `{{ $input.hello }}` → the string 'kinetic'.
      assert.equal(execution.output, "kinetic");
      assert.equal(execution.nodes.length, 2);
      assert.equal(execution.nodes.find((n: any) => n.nodeId === "o").status, "succeeded");

      // --- list + detail + retry + cancel paths ---------------------------------------------------------
      const listed = await invoke("executions.list", { workflowId: workflow.id });
      assert.ok(Array.isArray(listed) && listed.length >= 1);
      const retry = await invoke("executions.retry", { id: started.id });
      assert.equal(retry.status, "queued");
      assert.notEqual(retry.id, started.id);
      let retried: any;
      for (let attempt = 0; attempt < 100; attempt++) {
        retried = await invoke("executions.get", { id: retry.id });
        if (["succeeded", "failed", "cancelled"].includes(retried.status)) break;
        await delay(200);
      }
      assert.equal(retried.status, "succeeded");
      assert.equal(retried.output, "kinetic");

      // space scoping: another space id is forbidden unless allSpaces grants it
      const forbidden = await raw("workflows.create", { name: "Other", spaceId: "space-other", definition });
      assert.equal(forbidden.status, 403, `space_forbidden expected: ${JSON.stringify(forbidden.body)}`);

      // --- workflow update bumps draft version (only a definition change bumps), delete removes executions ----
      const renamed = await invoke("workflows.update", { id: workflow.id, name: "Echo v2" });
      assert.equal(renamed.name, "Echo v2");
      assert.equal(renamed.draftVersion, 1, "rename alone must not bump the draft version");
      const updated = await invoke("workflows.update", { id: workflow.id, definition });
      assert.equal(updated.draftVersion, 2);
      const removed = await invoke("workflows.delete", { id: workflow.id });
      assert.equal(removed.ok, true);
      const gone = await raw("executions.get", { id: started.id });
      assert.equal(gone.status, 404);
    } finally {
      if (child && child.exitCode === null) process.kill(-child.pid!, "SIGTERM");
      await delay(500);
      await cleanupTestWorkDir(workDir).catch(() => undefined);
    }
  });
});

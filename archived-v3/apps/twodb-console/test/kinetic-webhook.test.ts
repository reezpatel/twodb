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

describe("Kinetic webhook + SSE (HTTP surface)", { skip: !enabled }, () => {
  it("triggers a published webhook workflow through the gateway and streams execution events", { timeout: 240_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-kinetic-wh-");
    const staged = await stagePluginForTest(root, workDir, "plugins/kinetic", "Kinetic (webhook integration)");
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
          AUTH_SECRET: `kinetic-wh-${crypto.randomUUID()}`,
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
      child.stdout?.on("data", (chunk) => (logs += chunk));
      child.stderr?.on("data", (chunk) => (logs += chunk));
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
        } catch {}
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
      const raw = (method: string, payload: unknown = {}) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: [spaceId], allSpaces: false, payload } });
      const invoke = async (method: string, payload: unknown = {}) => {
        const response = await raw(method, payload);
        assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
        return response.body.value;
      };

      // A webhook-trigger workflow, published: POST /apps/<id>/hooks/<publicId> should queue an execution.
      const definition = {
        nodes: [
          {
            id: "t",
            key: "trigger",
            name: "Webhook trigger",
            type: "trigger",
            position: { x: 0, y: 0 },
            config: { kind: "webhook", publicId: "it-hook-1", secret: "s3cret" },
          },
          { id: "o", key: "out", name: "Output", type: "output", position: { x: 200, y: 0 }, config: {}, input: "{{ $trigger.body.thing }}" },
        ],
        edges: [{ id: "e1", source: "t", target: "o" }],
      };
      const workflow = await invoke("workflows.create", { name: "Hook flow", spaceId, definition });
      await invoke("workflows.publish", { id: workflow.id });

      // Create a workspace API key so the gateway can authenticate our webhook call.
      const created = await request(`/api/workspaces/${workspaceId}/api-keys`, {
        method: "POST",
        token,
        body: { name: "kinetic-test", pluginIds: [pluginId] },
      });
      assert.equal(created.status, 200, `api key creation failed: ${JSON.stringify(created.body)}`);
      const apiKey = (created.body as any).key ?? (created.body as any).apiKey;
      assert.ok(typeof apiKey === "string" && apiKey.length > 10, `no key material: ${JSON.stringify(created.body)}`);

      // Wrong secret → 401; correct secret → 202 { executionId }.
      const unauth = await request(`/apps/${pluginId}/hooks/it-hook-1`, { method: "POST", headers: { "x-api-key": apiKey }, body: { thing: 42 } });
      assert.equal(unauth.status, 401, `webhook without the trigger secret must 401: ${JSON.stringify(unauth.body)}`);
      const accepted = await request(`/apps/${pluginId}/hooks/it-hook-1`, {
        method: "POST",
        headers: { "x-api-key": apiKey, "x-webhook-secret": "s3cret", "idempotency-key": "once-1" },
        body: { thing: 42 },
      });
      assert.equal(accepted.status, 202, `webhook call failed: ${JSON.stringify(accepted.body)}`);
      const executionId = (accepted.body as any).executionId;
      assert.ok(executionId, `no executionId: ${JSON.stringify(accepted.body)}`);

      // Idempotency: same key → same execution id, no duplicate.
      const replay = await request(`/apps/${pluginId}/hooks/it-hook-1`, {
        method: "POST",
        headers: { "x-api-key": apiKey, "x-webhook-secret": "s3cret", "idempotency-key": "once-1" },
        body: { thing: 42 },
      });
      assert.equal((replay.body as any).executionId, executionId, "idempotency-key must dedupe to the same execution");

      // Unknown publicId → 404.
      const missing = await request(`/apps/${pluginId}/hooks/nope`, { method: "POST", headers: { "x-api-key": apiKey }, body: {} });
      assert.equal(missing.status, 404);

      // The execution runs to completion and resolves the payload through the mapping.
      let execution: any;
      for (let attempt = 0; attempt < 100; attempt++) {
        execution = await invoke("executions.get", { id: executionId });
        if (["succeeded", "failed", "cancelled"].includes(execution.status)) break;
        await delay(200);
      }
      assert.equal(execution.status, "succeeded", `webhook execution: ${JSON.stringify(execution)}`);
      assert.equal(execution.output, 42);
      assert.equal(execution.trigger.type, "webhook");

      // SSE stream: at least one execution event frame arrives for a finished execution.
      const sse = await fetch(`http://localhost:${port}/apps/${pluginId}/executions/${executionId}/stream`, { headers: { "x-api-key": apiKey } });
      assert.equal(sse.status, 200);
      const reader = sse.body!.getReader();
      const { value } = await reader.read();
      const frame = Buffer.from(value!).toString("utf8");
      reader.cancel();
      assert.match(frame, /event: execution\ndata: .+\n\n/, `unexpected SSE frame: ${JSON.stringify(frame.slice(0, 200))}`);
    } finally {
      if (child && child.exitCode === null) process.kill(-child.pid!, "SIGTERM");
      await delay(500);
      await cleanupTestWorkDir(workDir).catch(() => undefined);
    }
  });
});

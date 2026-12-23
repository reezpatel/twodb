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

describe("Decode plugin", { skip: !enabled }, () => {
  it("serves CRUD RPCs scoped to the workspace/Space", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-decode-test-");
    const { pluginId, source: staged } = await stagePluginForTest(root, workDir, "plugins/decode", "Decode (integration)");
    const port = await freePort();
    let child: ChildProcess | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `draw-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged,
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
          body: options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body),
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

      const agent = await invoke("agents.create", { type: "sub_agent", name: "reviewer", instruction: "Review code", description: "d" });
      assert.equal(agent.name, "reviewer");
      assert.equal(
        (await invoke("agents.list")).some((a: any) => a.id === agent.id),
        true,
      );
      const skill = await invoke("skills.create", { name: "s1", description: "x", content: "hello", scope: { mode: "global", all: true, ids: [] } });
      assert.equal((await invoke("skills.get", { id: skill.id })).name, "s1");
      const mem = await invoke("memories.create", { level: "organization", title: "t", content: "c" });
      assert.equal(
        (await invoke("memories.list")).some((m: any) => m.id === mem.id),
        true,
      );
      const mcp = await invoke("mcp.create", { name: "m1", url: "https://example.com/mcp" });
      assert.equal(mcp.name, "m1");
      assert.equal((await raw("mcp.create", { name: "m1", url: "https://example.com/x" })).status >= 400, true);
      assert.equal((await invoke("settings.globalInstruction.set", { content: "be nice" })).content, "be nice");
      assert.equal((await invoke("settings.globalInstruction.get")).content, "be nice");
      const missing = await raw("agents.get", { id: "nope" });
      assert.equal(missing.status, 404, JSON.stringify(missing.body));
      await invoke("agents.delete", { id: agent.id });

      // browser WebSocket: join an unknown session -> error frame; socket authenticated via host-signed invocation
      const { WebSocket } = await import("ws");
      const frames: any[] = [];
      const ws = new WebSocket(`ws://localhost:${port}/api/plugin-ws/${pluginId}/ws?workspaceId=${workspaceId}&spaceIds=${spaceId}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      await new Promise<void>((resolve, reject) => {
        ws.on("open", () => resolve());
        ws.on("error", reject);
      });
      ws.on("message", (m) => frames.push(JSON.parse(String(m))));
      ws.on("close", (code, reason) => frames.push({ closed: code, reason: String(reason) }));
      ws.send(JSON.stringify({ type: "join", sessionId: "nope" }));
      for (let i = 0; i < 50 && frames.length === 0; i++) await delay(100);
      assert.equal(frames[0]?.type, "error", JSON.stringify(frames) + logs.slice(-3000));
      ws.close();
    } finally {
      if (child && child.exitCode === null) {
        try {
          process.kill(-child.pid!, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
        await delay(500);
      }
      await cleanupTestWorkDir(workDir);
    }
  });
});

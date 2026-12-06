import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import WebSocket from "ws";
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

describe("Dispatch Effect plugin", { skip: !enabled }, () => {
  it("installs, enrolls a runner, executes work, and isolates workspaces", { timeout: 90_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-dispatch-test-");
    // Stage under a unique id: installing the real `dispatch` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/dispatch", "Dispatch (integration)");
    const pluginId = staged.pluginId;
    const port = await freePort();
    let child: ChildProcess | undefined;
    let logs = "";
    const sockets = new Set<WebSocket>();
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `dispatch-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged.source,
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
          S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
          S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
          S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "twodb",
          S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret",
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
      const request = async (pathname: string, options: { method?: string; token?: string; body?: unknown } = {}) => {
        const response = await fetch(`http://localhost:${port}${pathname}`, {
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
          /* text */
        }
        return { status: response.status, body };
      };
      let identity: any;
      for (let attempt = 0; attempt < 200; attempt++) {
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
      const invoke = async (method: string, payload: unknown = {}, workspace = workspaceId) => {
        const response = await request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId: workspace, spaceIds: [spaceId], payload } });
        assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
        return response.body.value;
      };
      assert.deepEqual(await invoke("runners.list"), []);
      const apiKey = await request(`/api/workspaces/${workspaceId}/api-keys`, {
        token,
        body: { name: "Dispatch REST integration", spaceIds: [spaceId], pluginIds: [pluginId] },
      });
      assert.equal(apiKey.status, 200, JSON.stringify(apiKey.body));
      const restRunners = await request(`/apps/${pluginId}/runners`, { token: apiKey.body.key });
      assert.equal(restRunners.status, 200, JSON.stringify(restRunners.body));
      assert.deepEqual(restRunners.body, []);
      const enrollment = await invoke("enrollment.create", { name: "integration" });
      assert.match(enrollment.key, /^twodbenroll_/);
      assert.equal("token_hash" in enrollment.token, false);

      const runner = new WebSocket(`ws://localhost:${port}/api/plugin-ws/${pluginId}/runner-ws?enroll=${encodeURIComponent(enrollment.key)}`);
      sockets.add(runner);
      const frames = new Map<string, any[]>();
      const waiters = new Map<string, () => void>();
      runner.on("close", (code, reason) => {
        logs += `\n[test runner closed] ${code} ${String(reason)}\n`;
      });
      runner.on("error", (error) => {
        logs += `\n[test runner error] ${String(error)}\n`;
      });
      runner.on("message", (raw) => {
        const frame = JSON.parse(String(raw));
        const key = frame.callId ?? frame.type;
        frames.set(key, [...(frames.get(key) ?? []), frame]);
        waiters.get(key)?.();
        if (frame.type === "exec") {
          runner.send(JSON.stringify({ type: "result", callId: frame.callId, exitCode: 0, stdout: `ran:${frame.command}`, stderr: "" }));
        }
        if (frame.type === "jobCreate") {
          runner.send(JSON.stringify({ type: "jobLog", jobId: frame.jobId, seq: 1, stream: "stdout", line: "hello from runner" }));
          runner.send(JSON.stringify({ type: "jobStatus", jobId: frame.jobId, status: "completed", exitCode: 0 }));
        }
      });
      const waitFrame = async (key: string) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          const found = frames.get(key)?.[0];
          if (found) return found;
          await new Promise<void>((resolve) => {
            waiters.set(key, resolve);
            setTimeout(resolve, 50);
          });
        }
        throw new Error(`Missing frame ${key}`);
      };
      await once(runner, "open");
      runner.send(JSON.stringify({ type: "hello", name: "test-runner", kind: "host", meta: { os: "linux", arch: "x64", version: "test" } }));
      const hello = await waitFrame("helloAck");
      assert.equal(hello.name, "test-runner");
      assert.match(hello.runnerKey, /^twodbrun_/);
      const runners = await invoke("runners.list");
      assert.equal(runners.length, 1);
      assert.equal(runners[0].status, "online");
      assert.equal("token_hash" in runners[0], false);
      const result = await invoke("exec.run", { runnerId: "test-runner", command: "printf hello" });
      assert.equal(result.stdout, "ran:printf hello");
      assert.equal(result.exitCode, 0);
      const call = await invoke("calls.start", { runnerId: "test-runner", command: "printf stream" });
      runner.send(JSON.stringify({ type: "output", callId: call.callId, stream: "stdout", chunk: "streamed" }));
      runner.send(JSON.stringify({ type: "output", callId: call.callId, done: true, exitCode: 0 }));
      runner.send(JSON.stringify({ type: "output", callId: "unknown-call", stream: "stdout", chunk: "must not persist" }));
      let events: any[] = [];
      for (let attempt = 0; attempt < 100; attempt++) {
        events = (await invoke("calls.events", { callId: call.callId })).events;
        if (events.some((event) => event.type === "done")) break;
        await delay(50);
      }
      assert.equal(events.find((event) => event.type === "output")?.chunk, "streamed");
      assert.deepEqual((await invoke("calls.events", { callId: "unknown-call" })).events, []);
      const job = await invoke("jobs.create", { runnerId: "test-runner", command: "echo hello" });
      for (let attempt = 0; attempt < 100; attempt++) {
        const current = await invoke("jobs.get", { id: job.id });
        if (current.status === "completed") break;
        await delay(50);
      }
      const logsResult = await invoke("jobs.logs", { id: job.id });
      assert.deepEqual(
        logsResult.lines.map((line: any) => line.line),
        ["hello from runner"],
      );
      assert.equal((await invoke("jobs.get", { id: job.id })).status, "completed");
      const forbidden = await request(`/api/plugins/${pluginId}/runners.list`, { token, body: { workspaceId: "not-a-member", spaceIds: [], payload: {} } });
      assert.equal(forbidden.status, 403);
      const assets = await request(`/plugin-assets/${pluginId}/ui.css`, { token });
      assert.equal(assets.status, 200);
      assert.match(String(assets.body), /dispatch-plugin/);
      const badSocket = new WebSocket(`ws://localhost:${port}/api/plugin-ws/${pluginId}/runner-ws?key=invalid`);
      sockets.add(badSocket);
      const closeCode = await new Promise<number>((resolve) => badSocket.once("close", resolve));
      assert.equal(closeCode, 4401);
    } catch (error) {
      assert.fail(`${String(error)}\n${logs.slice(-16_000)}`);
    } finally {
      for (const socket of sockets) {
        socket.on("error", () => undefined);
        if (socket.readyState === WebSocket.CONNECTING) socket.close();
        else socket.terminate();
      }
      if (child && child.exitCode === null && child.signalCode === null) {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
        else child.kill("SIGTERM");
        const force = setTimeout(() => {
          if (child?.pid) process.kill(-child.pid, "SIGKILL");
        }, 7000);
        await once(child, "close");
        clearTimeout(force);
      }
      await cleanupTestWorkDir(workDir);
    }
  });
});

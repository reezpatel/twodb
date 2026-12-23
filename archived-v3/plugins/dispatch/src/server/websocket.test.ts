import { AuthHeaders, signInvocationBody } from "@twodb/plugin-protocol";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import { Effect, Layer, ManagedRuntime } from "effect";
import WebSocket from "ws";
import { createDispatchWebsocket } from "./websocket.js";
import { DispatchHub, RunnerHub } from "./hub.js";
import { DispatchRepository, type RunnerRow } from "./repository.js";

const runner: RunnerRow = {
  id: "runner-id",
  workspace_id: "workspace-id",
  name: "divine",
  token_hash: "stored-hash",
  meta_json: "{}",
  status: "offline",
  last_seen_at: null,
  created_at: new Date().toISOString(),
};

function browserInvocation() {
  const body = {
    invocationId: "test-invocation",
    caller: { kind: "host", pluginId: null },
    actor: { kind: "automation", userId: null, workspaceId: runner.workspace_id, spaceFilter: { kind: "all", ids: [] }, authzVersion: "1" },
    delegationId: null,
    capabilities: [],
    deadline: new Date(Date.now() + 60_000).toISOString(),
    traceId: "test-trace",
    targetPluginId: "dispatch",
  };
  const key = Buffer.from("test-invocation-key", "base64url");
  return Buffer.from(JSON.stringify({ ...body, proof: signInvocationBody(body, key) })).toString("base64url");
}

async function socketProbe(
  t: { after: (fn: () => void | Promise<void>) => void },
  options: { hub?: RunnerHub; enrollment?: boolean; repository?: Record<string, unknown> } = {},
) {
  const hub = options.hub ?? new RunnerHub();
  const repo = Layer.succeed(DispatchRepository, {
    runnerByKey: () => Effect.promise(() => new Promise<RunnerRow>((resolve) => setTimeout(() => resolve(runner), 100))),
    enrollmentByKey: () =>
      Effect.promise(() => new Promise((resolve) => setTimeout(() => resolve({ id: "enrollment", workspace_id: runner.workspace_id }), 100))),
    runnerByName: () => Effect.succeed(undefined),
    createRunner: () => Effect.succeed({ runner, key: "twodbrun_test-key" }),
    enrollmentUsed: () => Effect.void,
    updateRunner: () => Effect.void,
    failRunnerCalls: () => Effect.succeed([]),
    appendCallEvent: () => Effect.void,
    runnerById: () => Effect.succeed(runner),
    listRunners: () => Effect.succeed([]),
    ...options.repository,
  } as any);
  const runtime = ManagedRuntime.make(Layer.mergeAll(Layer.succeed(DispatchHub, hub), repo));
  const websocket = createDispatchWebsocket(runtime, "test-invocation-key");
  const server = http.createServer((_req, res) => res.writeHead(404).end());
  server.on("upgrade", (request, socket, head) => websocket.handleUpgrade(request, socket, head));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await websocket.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await runtime.dispose();
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/runner-ws?${options.enrollment ? "enroll=enrollment-key" : "key=persisted-runner-key"}`);
  const received: any[] = [];
  const closed: Array<[number, string]> = [];
  ws.on("message", (raw) => received.push(JSON.parse(String(raw))));
  ws.on("close", (code, reason) => closed.push([code, String(reason)]));
  await new Promise<void>((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  // Real runners send this immediately, normally before the auth query returns.
  ws.send(JSON.stringify({ type: "hello", name: "divine", kind: "host", meta: { os: "linux" } }));
  return { ws, received, closed, port: address.port };
}

describe("Dispatch runner WebSocket authentication handshake", () => {
  it("acknowledges an immediate hello sent with a persisted runner key", async (t) => {
    const { ws, received, closed } = await socketProbe(t);
    t.after(() => ws.terminate());
    const deadline = Date.now() + 1000;
    while (!received.some((frame) => frame.type === "helloAck") && !closed.length && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(closed, [], "the socket must not hang or close without an acknowledgement");
    const ack = received.find((frame) => frame.type === "helloAck");
    assert.deepEqual(ack, { type: "helloAck", name: "divine", workspaceId: "workspace-id" });
  });

  it("closes visibly when processing an early hello fails", async (t) => {
    const hub = new RunnerHub();
    hub.register = () => {
      throw new Error("test registration failure");
    };
    const { ws, closed } = await socketProbe(t, { hub });
    t.after(() => ws.terminate());
    const originalError = console.error;
    console.error = () => undefined;
    t.after(() => {
      console.error = originalError;
    });
    const deadline = Date.now() + 1000;
    while (!closed.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(closed, [[1011, "runner frame failed"]]);
  });

  it("terminates streamed calls when their runner disconnects", async (t) => {
    const ended: string[] = [];
    const terminal: any[] = [];
    const { ws, received } = await socketProbe(t, {
      repository: {
        failRunnerCalls: (runnerId: string) =>
          Effect.sync(() => {
            assert.equal(runnerId, runner.id);
            ended.push(runnerId);
            terminal.push({ type: "done", callId: "call-1", error: "Runner disconnected" });
            return [{ id: "call-1" }];
          }),
      },
    });
    t.after(() => ws.terminate());
    const deadline = Date.now() + 1000;
    while (!received.some((frame) => frame.type === "helloAck") && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    ws.terminate();
    const closedDeadline = Date.now() + 1000;
    while (!ended.length && Date.now() < closedDeadline) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(ended, [runner.id]);
    assert.equal(terminal[0].error, "Runner disconnected");
  });

  it("stores the latest host stats without discarding runner capabilities", async (t) => {
    const patches: any[] = [];
    const { ws, received } = await socketProbe(t, {
      repository: {
        runnerById: () => Effect.succeed({ ...runner, meta_json: JSON.stringify({ capabilities: ["ai-pipelines"] }) }),
        updateRunner: (_id: string, patch: any) => Effect.sync(() => patches.push(patch)),
      },
    });
    t.after(() => ws.terminate());
    const deadline = Date.now() + 1000;
    while (!received.some((frame) => frame.type === "helloAck") && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    ws.send(
      JSON.stringify({
        type: "stats",
        stats: {
          hostname: "muse.lan",
          os: "linux",
          platform: "nixos",
          version: "26.05",
          cpu: { cores: 16, model: "Test CPU", usedPercent: 24.5 },
          memory: { totalBytes: 32000, usedBytes: 8000, usedPercent: 25 },
          network: { receiveBytesPerSecond: 1500000, transmitBytesPerSecond: 250000 },
          disks: [{ name: "/dev/nvme0n1p2", mountpoint: "/", totalBytes: 100000, usedBytes: 40000, usedPercent: 40 }],
        },
      }),
    );
    const savedDeadline = Date.now() + 1000;
    while (!patches.some((patch) => patch.meta_json && JSON.parse(patch.meta_json).system) && Date.now() < savedDeadline)
      await new Promise((resolve) => setTimeout(resolve, 10));
    const savedPatch = patches.find((patch) => patch.meta_json && JSON.parse(patch.meta_json).system);
    const saved = savedPatch ? JSON.parse(savedPatch.meta_json) : undefined;
    assert.ok(saved);
    assert.deepEqual(saved.capabilities, ["ai-pipelines"]);
    assert.equal(saved.system.cpu.usedPercent, 24.5);
    assert.equal(saved.system.memory.totalBytes, 32000);
    assert.equal(saved.system.network.receiveBytesPerSecond, 1500000);
    assert.equal(saved.system.network.transmitBytesPerSecond, 250000);
    assert.equal(saved.system.disks[0].mountpoint, "/");
    assert.ok(savedPatch?.last_seen_at);
    assert.ok(saved.system.reportedAt);
  });

  it("persists a final done frame before processing an immediate close", async (t) => {
    const frames: any[] = [];
    const { ws, received } = await socketProbe(t, {
      repository: {
        appendCallEvent: (_workspaceId: string, _runnerId: string, _callId: string, frame: any) => Effect.sync(() => frames.push(frame)),
      },
    });
    t.after(() => ws.terminate());
    const deadline = Date.now() + 1000;
    while (!received.some((frame) => frame.type === "helloAck") && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    ws.send(JSON.stringify({ type: "output", callId: "call-1", stream: "stdout", chunk: "done" }));
    ws.send(JSON.stringify({ type: "output", callId: "call-1", done: true, exitCode: 0 }));
    ws.close();
    const end = Date.now() + 1000;
    while (!frames.some((frame) => frame.type === "done") && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(frames.at(-1)?.type, "done");
  });

  it("still returns the one-time runner key for immediate enrollment hello", async (t) => {
    const { ws, received } = await socketProbe(t, { enrollment: true });
    t.after(() => ws.terminate());
    const deadline = Date.now() + 1000;
    while (!received.some((frame) => frame.type === "helloAck") && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(
      received.find((frame) => frame.type === "helloAck"),
      {
        type: "helloAck",
        name: "divine",
        workspaceId: "workspace-id",
        runnerKey: "twodbrun_test-key",
      },
    );
  });
});

describe("Dispatch browser WebSocket relays", () => {
  it("resolves the runner's open acknowledgement and relays binary VNC data", async (t) => {
    const { ws, received, port } = await socketProbe(t);
    t.after(() => ws.terminate());
    const deadline = Date.now() + 1000;
    while (!received.some((frame) => frame.type === "helloAck") && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));

    ws.on("message", (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === "proxyWsOpen") {
        ws.send(JSON.stringify({ type: "proxyWsOpenResult", callId: frame.callId, ok: true }));
        // VNC's server greeting can arrive before Dispatch subscribes to the
        // stream; the runner normally delivers it after the open result.
        setTimeout(() => ws.send(JSON.stringify({ type: "proxyWsData", callId: frame.callId, dataBase64: "UkZCIDAwMy4wMDgK" })), 10);
      }
      if (frame.type === "proxyWsWrite") {
        assert.equal(frame.dataBase64, "dGVzdC1jbGllbnQ=");
        ws.send(JSON.stringify({ type: "proxyWsClose", callId: frame.callId }));
      }
    });
    const browser = new WebSocket(`ws://127.0.0.1:${port}/runners/divine/proxy-ws?port=9309&path=%2Fwebsockify`, {
      headers: { [AuthHeaders.invocation]: browserInvocation() },
    });
    t.after(() => browser.terminate());
    const greeting = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("proxy open was not acknowledged")), 1000);
      browser.once("message", (raw) => {
        clearTimeout(timeout);
        resolve(String(raw));
      });
      browser.once("error", reject);
    });
    assert.equal(greeting, "UkZCIDAwMy4wMDgK");
    browser.send("dGVzdC1jbGllbnQ=");
    await new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("client data was not relayed")), 1000);
      browser.once("close", (code) => {
        clearTimeout(timeout);
        resolve(code);
      });
      browser.once("error", reject);
    });
    const open = received.find((frame) => frame.type === "proxyWsOpen");
    assert.equal(open.port, 9309);
    assert.equal(open.path, "/websockify");
  });

  it("closes promptly when the runner rejects the upstream connection", async (t) => {
    const { ws, received, port } = await socketProbe(t);
    t.after(() => ws.terminate());
    const deadline = Date.now() + 1000;
    while (!received.some((frame) => frame.type === "helloAck") && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    ws.on("message", (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === "proxyWsOpen") ws.send(JSON.stringify({ type: "proxyWsOpenResult", callId: frame.callId, error: "connection refused" }));
    });
    const browser = new WebSocket(`ws://127.0.0.1:${port}/runners/divine/proxy-ws?port=9309&path=%2Fwebsockify`, {
      headers: { [AuthHeaders.invocation]: browserInvocation() },
    });
    t.after(() => browser.terminate());
    const closed = await new Promise<[number, string]>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("runner error was not propagated")), 1000);
      browser.once("close", (code, reason) => {
        clearTimeout(timeout);
        resolve([code, String(reason)]);
      });
      browser.once("error", reject);
    });
    assert.deepEqual(closed, [1011, "connection refused"]);
  });
});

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

async function socketProbe(t: { after: (fn: () => void | Promise<void>) => void }, options: { hub?: RunnerHub; enrollment?: boolean } = {}) {
  const hub = options.hub ?? new RunnerHub();
  const repo = Layer.succeed(DispatchRepository, {
    runnerByKey: () => Effect.promise(() => new Promise<RunnerRow>((resolve) => setTimeout(() => resolve(runner), 100))),
    enrollmentByKey: () =>
      Effect.promise(() => new Promise((resolve) => setTimeout(() => resolve({ id: "enrollment", workspace_id: runner.workspace_id }), 100))),
    runnerByName: () => Effect.succeed(undefined),
    createRunner: () => Effect.succeed({ runner, key: "twodbrun_test-key" }),
    enrollmentUsed: () => Effect.void,
    updateRunner: () => Effect.void,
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
  return { ws, received, closed };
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

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect, Either, Layer } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import { handlers } from "./handlers.js";
import { DispatchHub, RunnerHub, type RunnerSocket } from "./hub.js";
import { DispatchRepository, type RunnerRow } from "./repository.js";

const WS = "ws-1";
const invocation = { actor: { workspaceId: WS, userId: "u", kind: "user" } } as never;

function row(name: string, capabilities: string[]): RunnerRow {
  return {
    id: `id-${name}`,
    workspace_id: WS,
    name,
    token_hash: "x",
    meta_json: JSON.stringify({ capabilities }),
    status: "online",
    last_seen_at: null,
    created_at: new Date().toISOString(),
  };
}

/** A fake runner socket. `onFrame` sees every frame Dispatch sends and may answer through the hub. */
function setup(runners: Array<{ name: string; capabilities: string[] }>, onFrame: (frame: any, hub: RunnerHub, runner: RunnerSocket) => void) {
  const hub = new RunnerHub();
  const rows = new Map<string, RunnerRow>();
  const sockets = new Map<string, RunnerSocket>();
  const sent: any[] = [];
  for (const r of runners) {
    const socket = {
      send: (raw: string) => {
        const frame = JSON.parse(raw);
        sent.push(frame);
        queueMicrotask(() => onFrame(frame, hub, sockets.get(r.name)!));
      },
      close: () => undefined,
    } as never;
    const sock: RunnerSocket = { runnerId: `id-${r.name}`, workspaceId: WS, name: r.name, socket, lastSeen: Date.now() };
    sockets.set(r.name, sock);
    hub.register(sock);
    rows.set(`id-${r.name}`, row(r.name, r.capabilities));
  }
  const repo = Layer.succeed(DispatchRepository, { runnerById: (_ws: string, id: string) => Effect.succeed(rows.get(id)) } as never);
  const layer = Layer.mergeAll(Layer.succeed(DispatchHub, hub), repo);
  const call = (method: string, input: unknown) =>
    Effect.runPromise(Effect.either((handlers as any)[method](input).pipe(Effect.provide(layer), Effect.provideService(CurrentInvocation, invocation)) as Effect.Effect<any, any>));
  return { hub, sent, call };
}

const ok = (hub: RunnerHub, frame: any, extra: Record<string, unknown> = {}) => hub.resolve(frame.callId, { type: "result", callId: frame.callId, ...extra });

describe("Dispatch browser RPCs", () => {
  it("forwards ensure to the runner with de-duplicated spaces and returns its instances", async () => {
    const { call, sent } = setup([{ name: "divine", capabilities: ["browsers"] }], (frame, hub) =>
      ok(hub, frame, { instances: [{ space: "a", state: "starting" }, { space: "b", state: "starting" }] }),
    );
    const res = await call("browser.ensure", { runnerId: "divine", spaces: ["a", "b", "a"] });
    assert.ok(Either.isRight(res));
    assert.deepEqual((res as any).right.instances.map((i: any) => i.space), ["a", "b"]);
    assert.equal(sent[0].type, "browserEnsure");
    assert.deepEqual(sent[0].spaces, ["a", "b"]);
  });

  it("allows clearing every space", async () => {
    const { call, sent } = setup([{ name: "divine", capabilities: ["browsers"] }], (frame, hub) => ok(hub, frame, { instances: [] }));
    const res = await call("browser.ensure", { runnerId: "divine", spaces: [] });
    assert.ok(Either.isRight(res));
    assert.deepEqual(sent[0].spaces, []);
  });

  it("rejects a runner that was not started with --browsers, without sending anything", async () => {
    const { call, sent } = setup([{ name: "plain", capabilities: ["ai-pipelines"] }], () => assert.fail("must not reach the runner"));
    const res = await call("browser.ensure", { runnerId: "plain", spaces: ["a"] });
    assert.ok(Either.isLeft(res));
    assert.equal((res as any).left.code, "browsers_unavailable");
    assert.equal(sent.length, 0);
  });

  it("rejects an offline or unknown runner", async () => {
    const { call } = setup([], () => undefined);
    const res = await call("browser.list", { runnerId: "ghost" });
    assert.ok(Either.isLeft(res));
    assert.equal((res as any).left.code, "runner_offline");
  });

  it("validates space ids so they cannot become path traversal on the runner", async () => {
    const { call, sent } = setup([{ name: "divine", capabilities: ["browsers"] }], () => undefined);
    for (const bad of ["../x", "a/b", "", ".hidden", "a b", "x".repeat(65)]) {
      const res = await call("browser.ensure", { runnerId: "divine", spaces: [bad] });
      assert.ok(Either.isLeft(res), `${JSON.stringify(bad)} should be rejected`);
      assert.equal((res as any).left.code, "invalid_input");
    }
    const status = await call("browser.status", { runnerId: "divine", space: "../etc" });
    assert.equal((status as any).left.code, "invalid_input");
    assert.equal(sent.length, 0);
  });

  it("caps the number of spaces per request", async () => {
    const { call } = setup([{ name: "divine", capabilities: ["browsers"] }], () => undefined);
    const spaces = Array.from({ length: 33 }, (_, i) => `s${i}`);
    assert.equal(((await call("browser.ensure", { runnerId: "divine", spaces })) as any).left.code, "invalid_input");
  });

  it("maps stop, wipe, status and list to the matching runner frames", async () => {
    const { call, sent } = setup([{ name: "divine", capabilities: ["browsers"] }], (frame, hub) => ok(hub, frame, { instances: [] }));
    await call("browser.stop", { runnerId: "divine", space: "a" });
    await call("browser.stop", { runnerId: "divine", space: "a", wipe: true });
    await call("browser.wipe", { runnerId: "divine", space: "a" });
    await call("browser.status", { runnerId: "divine", space: "a" });
    await call("browser.list", { runnerId: "divine" });
    assert.deepEqual(
      sent.map((f) => [f.type, f.space, f.wipe]),
      [["browserStop", "a", false], ["browserStop", "a", true], ["browserWipe", "a", undefined], ["browserStatus", "a", undefined], ["browserList", undefined, undefined]],
    );
  });

  it("surfaces a runner-side error (for example missing prerequisites) as a failure", async () => {
    const { call } = setup([{ name: "divine", capabilities: ["browsers"] }], (frame, hub) =>
      ok(hub, frame, { error: "missing prerequisites: node, npm", code: "prerequisites_missing" }),
    );
    const res = await call("browser.ensure", { runnerId: "divine", spaces: ["a"] });
    assert.ok(Either.isLeft(res));
    assert.match(String((res as any).left.message), /missing prerequisites/);
  });
});

describe("Dispatch proxy.http timeout", () => {
  /** A runner that acks at once, then streams the response after `afterMs`. */
  function proxyRunner(afterMs: number, outcome: "ok" | "disconnect" = "ok") {
    return setup([{ name: "divine", capabilities: [] }], (frame, hub) => {
      if (frame.type !== "proxyHttp") return;
      ok(hub, frame, { ok: true });
      setTimeout(() => {
        // What a real disconnect does (websocket.ts): drop the runner from the hub, then fail whatever is still pending.
        if (outcome === "disconnect") {
          hub.drop("id-divine");
          return hub.failRunner("id-divine");
        }
        hub.publish(frame.callId, { type: "proxyHttpResponse", callId: frame.callId, status: 200, headers: { "Content-Type": "text/plain" } });
        hub.publish(frame.callId, { type: "proxyHttpChunk", callId: frame.callId, dataBase64: Buffer.from("hello").toString("base64") });
        hub.publish(frame.callId, { type: "proxyHttpEnd", callId: frame.callId });
      }, afterMs);
    });
  }

  it("returns the body and lower-cased headers", async () => {
    const { call } = proxyRunner(10);
    const res = await call("proxy.http", { name: "divine", port: 8080 });
    assert.ok(Either.isRight(res));
    const out = (res as any).right;
    assert.equal(out.status, 200);
    assert.equal(Buffer.from(out.bodyBase64, "base64").toString(), "hello");
    assert.equal(out.headers["content-type"], "text/plain");
  });

  it("times out at the requested timeoutMs, not the old fixed 25 s", async () => {
    const { call } = proxyRunner(5_000);
    const started = Date.now();
    const res = await call("proxy.http", { name: "divine", port: 8080, timeoutMs: 200 });
    assert.ok(Either.isLeft(res));
    assert.equal((res as any).left.code, "proxy_failed");
    assert.match(String((res as any).left.message), /timed out/);
    assert.ok(Date.now() - started < 2_000, "must give up near the requested deadline");
  });

  it("waits longer than the default when asked to", async () => {
    // The response lands after the requested deadline is comfortably far away.
    const { call } = proxyRunner(400);
    const res = await call("proxy.http", { name: "divine", port: 8080, timeoutMs: 5_000 });
    assert.ok(Either.isRight(res));
  });

  it("timeoutMs 0 waits past any finite limit and still returns the response", async () => {
    const { call } = proxyRunner(600);
    const res = await call("proxy.http", { name: "divine", port: 8080, timeoutMs: 0 });
    assert.ok(Either.isRight(res));
    assert.equal((res as any).right.status, 200);
  });

  it("timeoutMs 0 still ends promptly when the runner disconnects", async () => {
    const { call } = proxyRunner(100, "disconnect");
    const started = Date.now();
    const res = await call("proxy.http", { name: "divine", port: 8080, timeoutMs: 0 });
    assert.ok(Either.isLeft(res), "a dropped runner must fail the request, not hang forever");
    assert.equal((res as any).left.code, "proxy_failed");
    assert.match(String((res as any).left.message), /disconnected/);
    assert.ok(Date.now() - started < 3_000);
  });

  it("rejects negative, fractional and absurd timeouts", async () => {
    const { call } = proxyRunner(10);
    for (const timeoutMs of [-1, 1.5, 3_600_001]) {
      const res = await call("proxy.http", { name: "divine", port: 8080, timeoutMs });
      assert.equal((res as any).left.code, "invalid_input", `${timeoutMs} should be invalid`);
    }
  });
});


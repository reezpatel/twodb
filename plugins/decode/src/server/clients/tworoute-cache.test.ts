import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import { buildRuntime } from "../runtime/services.js";
import { issuePluginInvocation } from "@twodb/plugin-sdk/server";
import { makeBridge } from "./host.js";

test("Two Router model caches are isolated by Space for browser and background clients", async () => {
  const calls: string[] = [];
  const client = {
    bootstrap: { pluginId: "decode", invocationKey: "test", hostSocketPath: "", token: "" },
    bridge: (_target: string, method: string) => {
      calls.push(method);
      return Effect.succeed({ data: [{ id: "space/model", owned_by: "test" }] });
    },
  } as never;
  const runtime = buildRuntime(client, {} as never, {} as never);
  const invocation = (ids: string[]) => issuePluginInvocation((client as any).bootstrap, { workspaceId: "w1", spaceIds: ids });
  await runtime.clientsFor(invocation(["space-a"])).tworoute.listModels();
  await runtime.clientsFor(invocation(["space-b"])).tworoute.listModels();
  await runtime.clientsFor(invocation(["space-a"])).tworoute.listModels();
  await runtime.backgroundClients("w1", "space-c").tworoute.listModels();
  await runtime.backgroundClients("w1", "space-c").tworoute.listModels();
  assert.equal(calls.length, 3, "each Space fetches once and then uses only its own cache");
});

test("each background bridge call mints a fresh short-lived invocation", async () => {
  const seen: Array<{ id: string; remainingMs: number }> = [];
  const client = {
    bridge: (_target: string, _method: string) =>
      Effect.flatMap(
        // The test invokes the bridge with CurrentInvocation provided by runWith.
        // Reading it here verifies the source is called separately per RPC.
        CurrentInvocation,
        (invocation) => {
          seen.push({ id: invocation.invocationId, remainingMs: Date.parse(invocation.deadline) - Date.now() });
          return Effect.succeed({ ok: true });
        },
      ),
  } as never;
  const runtime = buildRuntime({ bootstrap: { pluginId: "decode", invocationKey: "test", hostSocketPath: "", token: "" } } as never, {} as never, {} as never);
  const bridge = makeBridge(client, runtime.background("w1", "space-a"));
  await bridge("two-router", "completions.poll", { streamId: "not-logged" });
  await new Promise((resolve) => setTimeout(resolve, 10));
  await bridge("two-router", "completions.poll", { streamId: "not-logged" });
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0].id, seen[1].id);
  for (const call of seen) assert.ok(call.remainingMs > 55_000 && call.remainingMs <= 60_000, "each call has its own 60-second window");
});

test("model polling, long exec, and subagent waits stay valid beyond the old five-minute boundary", async () => {
  let now = 0;
  const realNow = Date.now;
  Date.now = () => now;
  const invocations: Array<{ id: string; deadline: string; method: string }> = [];
  const client = {
    bridge: {
      invoke: (input: { invocation: any; target: string; method: string }) =>
        Effect.map(
          Effect.gen(function* () {
            const invocation = input.invocation;
            const method = input.method;
            invocations.push({ id: invocation.invocationId, deadline: invocation.deadline, method });
            if (Date.parse(invocation.deadline) <= now) return yield* Effect.fail(new Error("expired invocation"));
            if (method === "models.openai") return { data: [{ id: "space/model", owned_by: "test" }] };
            if (method === "completions.start") return { streamId: "stream-1" };
            if (method === "completions.poll") return { chunks: [], nextAfter: 0, done: true };
            if (method === "calls.start") return { callId: "call-1" };
            if (method === "calls.events") return { events: [{ seq: 1, type: "done", exitCode: 0 }] };
            if (method === "runners.list") return [];
            return yield* Effect.fail(new Error(`unexpected method ${method}`));
          }),
          (value) => ({ value }),
        ),
    },
  };
  try {
    const runtime = buildRuntime(
      {
        bootstrap: { pluginId: "decode", invocationKey: "test", hostSocketPath: "", token: "" },
        bridge: (target: string, method: string, payload: unknown) =>
          Effect.flatMap(CurrentInvocation, (invocation) =>
            Effect.map(
              (
                client as unknown as {
                  bridge: { invoke(input: { invocation: any; target: string; method: string; payload: unknown }): Effect.Effect<{ value: unknown }, unknown> };
                }
              ).bridge.invoke({
                invocation,
                target,
                method,
                payload,
              }),
              (result) => result.value,
            ),
          ),
      } as never,
      {} as never,
      {} as never,
    );
    const deps = runtime.depsFor("w1", "space-a");
    await deps.tworoute.listModels();
    for await (const _ of deps.tworoute.streamChat({ model: "space/model", messages: [] })) void _;
    now = 4 * 60_000;
    for await (const _ of deps.tworoute.streamChat({ model: "space/model", messages: [] })) void _;
    now = 5 * 60_000 + 1;
    // Long shell work runs on the runner. Its polling client must not inherit
    // the invocation from when the agent started.
    for await (const _ of deps.dispatch.call("runner", "long-command", "/work", 600_000)) void _;
    now = 10 * 60_000;
    // wait_subagent is an in-process barrier: no expiring RPC is held while it
    // waits. The next parent/child provider or tool call receives fresh proof.
    for await (const _ of deps.tworoute.streamChat({ model: "space/model", messages: [] })) void _;
    await deps.dispatch.listRunners();
    assert.equal(new Set(invocations.map((call) => call.id)).size, invocations.length);
    assert.ok(invocations.every((call) => Date.parse(call.deadline) > 0));
    assert.ok(Date.parse(invocations.at(-1)!.deadline) >= 11 * 60_000);
    assert.equal(invocations.filter((call) => call.method === "completions.poll").length, 3);
    assert.equal(invocations.filter((call) => call.method === "calls.events").length, 1);
  } finally {
    Date.now = realNow;
  }
});

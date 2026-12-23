import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Context, Effect, Layer } from "effect";
import { BroadcastHub, BroadcastHubLive } from "./hub.js";
import { ToolkitRepository, toolkitError } from "./repository.js";
import { PluginClient, CurrentInvocation } from "@twodb/plugin-sdk/server";

const invocation = { invocationId: "test", caller: { kind: "plugin", pluginId: "toolkit" }, actor: { workspaceId: "ws" } } as any;
function hub(queueFails: boolean) {
  const repo = {
    broadcasts: { insert: () => Effect.void },
    instances: { get: () => Effect.succeed({ template_id: "attendee" }) },
    queues: {
      byInstance: () => Effect.succeed([{ id: "queue", name: "durable" }]),
      insert: () => (queueFails ? Effect.fail(toolkitError("queue_unavailable", "database unavailable", true)) : Effect.void),
    },
  };
  const client = { events: { publish: () => Effect.succeed({ id: "event", subscribers: 0 }) } };
  const layers = Layer.mergeAll(Layer.succeed(ToolkitRepository, repo as any), Layer.succeed(PluginClient, client as any));
  return Effect.runPromise(Effect.provide(BroadcastHub, Layer.provide(BroadcastHubLive, layers)));
}

void describe("Attendee durable broadcast publication", () => {
  void it("fails a durable publish when its requested queue cannot accept the event", async () => {
    const service = await hub(true);
    const outcome = await Effect.runPromiseExit(
      service
        .publish("ws", "instance", "attendee.bot.state_changed", { eventKey: "key" }, { requireDurable: true })
        .pipe(Effect.provideService(CurrentInvocation, invocation)),
    );
    assert.equal(outcome._tag, "Failure");
  });
  void it("retains best-effort behavior for existing connector callers", async () => {
    const service = await hub(true);
    await Effect.runPromise(service.publish("ws", "instance", "other.event", {}, undefined).pipe(Effect.provideService(CurrentInvocation, invocation)));
    const durable = await hub(false);
    await Effect.runPromise(
      durable
        .publish("ws", "instance", "attendee.bot.state_changed", { eventKey: "key" }, { requireDurable: true })
        .pipe(Effect.provideService(CurrentInvocation, invocation)),
    );
  });
});

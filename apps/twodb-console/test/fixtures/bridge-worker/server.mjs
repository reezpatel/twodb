import { Effect } from "effect";
import { CurrentInvocation, HostError, PluginClient, createSocketRpcClient, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { HostRpcs, PluginInvocation, WorkspaceActor } from "@twodb/plugin-protocol";

const bootstrap = await readPluginBootstrap();

const inspect = (payload) =>
  Effect.map(CurrentInvocation, (invocation) => ({
    payload,
    invocationId: invocation.invocationId,
    traceId: invocation.traceId,
    caller: invocation.caller,
    actor: invocation.actor,
    targetPluginId: invocation.targetPluginId,
    capabilities: invocation.capabilities,
  }));

const call = (input) =>
  Effect.gen(function* () {
    const invocation = yield* CurrentInvocation;
    const target = input?.target;
    if (typeof target !== "string") return yield* new HostError({ code: "invalid_input", message: "target is required", retryable: false });
    const method = typeof input?.method === "string" ? input.method : "bridge.inspect";
    const payload = input?.payload ?? null;

    if (input?.forgeWorkspaceId) {
      // Deliberately bypass PluginClient to emulate a compromised plugin changing
      // the signed actor before forwarding it to the authenticated host socket.
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const client = yield* createSocketRpcClient(HostRpcs, bootstrap.hostSocketPath, bootstrap.token);
          const forged = new PluginInvocation({
            ...invocation,
            actor: new WorkspaceActor({ ...invocation.actor, workspaceId: input.forgeWorkspaceId }),
          });
          const result = yield* client.bridge.invoke({ invocation: forged, target, method, payload });
          return result.value;
        }),
      );
    }

    return yield* Effect.map((yield* PluginClient).bridge(target, method, payload), (targetResult) => ({
      source: { invocationId: invocation.invocationId, traceId: invocation.traceId },
      target: targetResult,
    }));
  });

const getPreference = (input) =>
  Effect.flatMap(PluginClient, (host) => host.preferences.get("user", typeof input?.key === "string" ? input.key : "demo.lastspace"));

await runPlugin({
  definition: {
    id: bootstrap.pluginId,
    version: bootstrap.version,
    handlers: {
      "bridge.inspect": inspect,
      "bridge.call": call,
      "preferences.get": getPreference,
    },
  },
});

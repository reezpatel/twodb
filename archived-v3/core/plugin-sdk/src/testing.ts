import { Effect } from "effect";
import { SpaceFilter, WorkspaceActor, PluginInvocation } from "@twodb/plugin-protocol";

/** Test-only invocation with a fixed workspace. Never use to manufacture production auth. */
export function testInvocation(workspaceId = "workspace-test", spaceIds: string[] = []) {
  return new PluginInvocation({
    invocationId: "test-invocation",
    caller: { kind: "host", pluginId: null },
    actor: new WorkspaceActor({
      kind: "user",
      userId: "user-test",
      workspaceId,
      spaceFilter: spaceIds.length ? SpaceFilter.selected(spaceIds) : SpaceFilter.all,
      authzVersion: "test",
    }),
    delegationId: null,
    capabilities: [],
    deadline: new Date(Date.now() + 60_000).toISOString(),
    targetPluginId: null,
    traceId: "test-trace",
    proof: "test-proof",
  });
}

export const testEffect = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

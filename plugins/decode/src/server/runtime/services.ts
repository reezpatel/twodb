import { Context, Effect, Layer } from "effect";
import type { PgClient } from "@effect/sql-pg/PgClient";
import { issuePluginInvocation, PluginClient, type PluginClientService } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { DecodeRepository, type DecodeRepositoryService } from "../repository.js";
import { createDispatchClient } from "../clients/dispatch.js";
import { createTworouteClient } from "../clients/tworoute.js";
import { createLayerClient } from "../clients/layer.js";
import { createToodleClient } from "../clients/toodle.js";
import { makeCollabRepo } from "../collab/repo.js";
import { createCollabService, promiseCollabRepo, type CollabService } from "../collab/service.js";
import { consoleLog } from "../collab/log.js";
import { createToolkitClient } from "../clients/toolkit.js";
import { makeBlobStore, makeBridge, type InvocationSource } from "../clients/host.js";
import { WorkspaceHub } from "./hub.js";
import { SessionRunner } from "./session-runner.js";
import { createHeadlessRuns } from "./headless-runs.js";
import { promiseRepo, runEffect, type PromiseRepo } from "./repo.js";
import type { RunDeps } from "./agent-loop.js";

/** Host clients bound to one invocation source (a browser RPC's own invocation, or a freshly minted background one). */
export interface BoundClients {
  bridge: ReturnType<typeof makeBridge>;
  dispatch: ReturnType<typeof createDispatchClient>;
  tworoute: ReturnType<typeof createTworouteClient>;
  toolkit: ReturnType<typeof createToolkitClient>;
  layer: ReturnType<typeof createLayerClient>;
  toodle: ReturnType<typeof createToodleClient>;
  storage: ReturnType<typeof makeBlobStore>;
}

export interface DecodeRuntimeService {
  readonly repo: DecodeRepositoryService;
  readonly prepo: PromiseRepo;
  readonly client: PluginClientService;
  readonly hub: WorkspaceHub;
  readonly runner: SessionRunner;
  readonly headless: ReturnType<typeof createHeadlessRuns>;
  /** Toodle collaborator integration (collab.receive, cancel/rollback, bot sync). */
  readonly collab: CollabService;
  /** Clients acting as the caller of a browser RPC. */
  clientsFor(invocation: PluginInvocation): BoundClients;
  /** Clients for background work: every call mints a fresh plugin-signed invocation for the workspace/space. */
  backgroundClients(workspaceId: string, spaceId?: string): BoundClients;
  /** Return a factory of fresh per-RPC invocations; a long run never reuses its start-time credential. */
  background(workspaceId: string, spaceId?: string): InvocationSource;
  depsFor(workspaceId: string, spaceId?: string): RunDeps;
}

export class DecodeRuntime extends Context.Tag("@twodb/decode/Runtime")<DecodeRuntime, DecodeRuntimeService>() {}

/** Late-bound handle for synchronous hooks (CrudHooks.live …) that cannot reach the Effect context. */
export const runtimeRef: { current?: DecodeRuntimeService } = {};

let singleton: DecodeRuntimeService | undefined;

const bindClients = (client: PluginClientService, source: InvocationSource, cacheKey: string): BoundClients => {
  const bridge = makeBridge(client, source);
  return {
    bridge,
    dispatch: createDispatchClient(bridge),
    tworoute: createTworouteClient(bridge, cacheKey),
    toolkit: createToolkitClient(bridge),
    layer: createLayerClient(bridge),
    toodle: createToodleClient(bridge),
    storage: makeBlobStore(client, source),
  };
};

export function buildRuntime(
  client: PluginClientService,
  repo: DecodeRepositoryService,
  collabRepo: Effect.Effect.Success<typeof makeCollabRepo>,
): DecodeRuntimeService {
  const prepo = promiseRepo(repo);
  const hub = new WorkspaceHub();
  const fx = <A>(effect: Effect.Effect<A, unknown, never>) => runEffect(effect);

  const background =
    (workspaceId: string, spaceId?: string): InvocationSource =>
    () =>
      issuePluginInvocation(client.bootstrap, { workspaceId, spaceIds: spaceId ? [spaceId] : [], deadlineMs: 60_000 });
  const backgroundClients = (workspaceId: string, spaceId?: string) =>
    bindClients(client, background(workspaceId, spaceId), `bg:${workspaceId}:${spaceId ?? "*"}`);

  let runner!: SessionRunner;
  const depsFor = (workspaceId: string, spaceId?: string): RunDeps => {
    const c = backgroundClients(workspaceId, spaceId);
    return {
      repo: prepo,
      effectRepo: repo,
      fx,
      hub,
      tworoute: c.tworoute,
      dispatch: c.dispatch,
      toolkit: c.toolkit,
      layer: c.layer,
      storage: c.storage,
      // Child (subagent) runs register in the SessionRunner so their own room reports running + abortable.
      emitFor: (w, s) => runner.wrapEmit(w, s, { hub }),
    };
  };
  runner = new SessionRunner({ repo: prepo, depsFor });
  const headless = createHeadlessRuns(prepo, depsFor);
  const collab = createCollabService({
    repo: prepo,
    collab: promiseCollabRepo(collabRepo),
    depsFor,
    toodleFor: (workspaceId) => backgroundClients(workspaceId).toodle,
    log: consoleLog,
  });

  return {
    repo,
    prepo,
    client,
    hub,
    runner,
    headless,
    collab,
    // Calls delegated to decode by another plugin (e.g. membrain) must leave as decode: the console rejects a foreign
    // caller on decode's bridge target calls (models.list, runners.list, …). Decode's own user calls keep their invocation.
    clientsFor: (invocation) => {
      const fromPlugin = invocation.caller.kind === "plugin" && invocation.caller.pluginId !== client.bootstrap.pluginId;
      const source = fromPlugin
        ? background(invocation.actor.workspaceId, invocation.actor.spaceFilter.kind === "all" ? undefined : invocation.actor.spaceFilter.ids[0])
        : () => invocation;
      return bindClients(
        client,
        source,
        `ws:${invocation.actor.workspaceId}:${invocation.actor.spaceFilter.kind === "all" ? "*" : [...invocation.actor.spaceFilter.ids].sort().join(",")}`,
      );
    },
    backgroundClients,
    background,
    depsFor,
  };
}

/** One shared instance per process: the RPC runtime and the WebSocket runtime both resolve the same hub/runner. */
export const DecodeRuntimeLive: Layer.Layer<DecodeRuntime, never, DecodeRepository | PluginClient | PgClient> = Layer.effect(
  DecodeRuntime,
  Effect.gen(function* () {
    const repo = yield* DecodeRepository;
    const client = yield* PluginClient;
    const collabRepo = yield* makeCollabRepo;
    singleton ??= buildRuntime(client, repo, collabRepo);
    runtimeRef.current = singleton;
    return singleton;
  }),
);

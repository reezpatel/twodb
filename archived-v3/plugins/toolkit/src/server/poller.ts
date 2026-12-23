import { Duration, Effect, Fiber } from "effect";
import { CurrentInvocation, type PluginInvocation } from "@twodb/plugin-protocol";
import { ToolkitRepository } from "./repository.js";
import { ToolkitHost } from "./host.js";
import { getTemplate } from "./connectors/registry.js";

/**
 * Connector poller engine: a 15s tick runs poll() for every enabled instance whose template interval
 * has elapsed. Emits fan out through BroadcastHub (broadcast log + host event bus + durable queues).
 * `invocationFor(workspaceId)` mints the automation invocation the templates' host calls (bridge,
 * presign, events) run under — the poller is the plugin acting on behalf of the workspace.
 */
export function startPoller(
  invocationFor: (workspaceId: string) => PluginInvocation,
): Effect.Effect<Fiber.RuntimeFiber<void>, never, ToolkitRepository | ToolkitHost> {
  return Effect.gen(function* () {
    const repo = yield* ToolkitRepository;
    const host = yield* ToolkitHost;
    const lastRun = new Map<string, number>();
    const inFlight = new Set<string>();

    const getLive = (instanceId: string) =>
      repo.instances.listEnabled().pipe(
        Effect.map((rows) => rows.find((r) => r.id === instanceId)),
        Effect.flatMap((row) => (row ? repo.instances.getLive(row.workspace_id, row.id) : Effect.succeed(undefined))),
        Effect.catchAll(() => Effect.succeed(undefined)),
      );

    const runOne = (instanceId: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        const live = yield* getLive(instanceId);
        if (!live) return;
        const template = getTemplate(live.row.template_id);
        if (!template?.poll) return;
        const invocation = invocationFor(live.row.workspace_id);
        const rt = host.makeRuntime(live.row, live.config, invocation);
        yield* Effect.tryPromise({
          try: () => template.poll!(rt),
          catch: (error) => error,
        }).pipe(
          Effect.provideService(CurrentInvocation, invocation),
          Effect.tap(() =>
            live.row.health_status === "error" ? repo.instances.setHealth(live.row.workspace_id, instanceId, "ok", null).pipe(Effect.ignore) : Effect.void,
          ),
          Effect.tapError((error) =>
            Effect.zipRight(
              Effect.logWarning(`poller: ${template.id} instance ${live.row.name} failed: ${(error as Error)?.message ?? String(error)}`),
              repo.instances.setHealth(live.row.workspace_id, instanceId, "error", (error as Error)?.message ?? String(error)).pipe(Effect.ignore),
            ),
          ),
          Effect.ignore,
        );
      });

    /** Recovery: re-run the health check of an action_required instance; a success clears the status. */
    const recheckOne = (instanceId: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        const live = yield* getLive(instanceId);
        if (!live || live.row.health_status !== "action_required") return;
        const template = getTemplate(live.row.template_id);
        if (!template?.recheckIntervalMs) return;
        const invocation = invocationFor(live.row.workspace_id);
        const outcome = yield* host.evaluateHealth(template, live.row.workspace_id, instanceId, live.config, invocation);
        yield* repo.instances.setHealth(live.row.workspace_id, instanceId, outcome.status, outcome.message).pipe(Effect.ignore);
        if (outcome.status !== "action_required") yield* Effect.logInfo(`poller: instance ${live.row.name} recovered (${outcome.status})`);
      }).pipe(Effect.ignore);

    const tick: Effect.Effect<void> = Effect.gen(function* () {
      const rows = yield* repo.instances.listEnabled().pipe(
        Effect.tapError((error) => Effect.logWarning("poller: listing instances failed", error)),
        Effect.catchAll(() => Effect.succeed([] as readonly import("./db/rows.js").ConnectorInstanceRow[])),
      );
      const nowMs = Date.now();
      const work: Effect.Effect<void>[] = [];
      for (const row of rows) {
        if (inFlight.has(row.id)) continue;
        const template = getTemplate(row.template_id);
        if (template?.recheckIntervalMs && row.health_status === "action_required" && !template.pollWhenActionRequired) {
          const checkedAt = row.health_checked_at ? new Date(row.health_checked_at).getTime() : 0;
          if (nowMs - checkedAt >= template.recheckIntervalMs) {
            inFlight.add(row.id);
            work.push(
              Effect.ensuring(
                recheckOne(row.id),
                Effect.sync(() => inFlight.delete(row.id)),
              ),
            );
          }
          continue;
        }
        if (!template?.poll || !template.pollIntervalMs) continue;
        if (nowMs - (lastRun.get(row.id) ?? 0) < template.pollIntervalMs) continue;
        lastRun.set(row.id, nowMs);
        inFlight.add(row.id);
        work.push(
          Effect.ensuring(
            runOne(row.id),
            Effect.sync(() => inFlight.delete(row.id)),
          ),
        );
      }
      if (work.length) yield* Effect.all(work, { concurrency: 4 });
    });

    const loop = Effect.gen(function* () {
      yield* Effect.sleep(Duration.seconds(5)); // first tick shortly after boot
      while (true) {
        yield* tick;
        yield* Effect.sleep(Duration.seconds(15));
      }
    }).pipe(Effect.catchAllDefect((defect) => Effect.logError("poller loop defect", defect)));

    yield* Effect.logInfo("poller: started");
    return yield* Effect.forkDaemon(loop);
  });
}

import { Context, Effect, Layer } from "effect";
import { CurrentInvocation, PluginClient } from "@twodb/plugin-sdk/server";
import { ToolkitRepository } from "./repository.js";

export interface BroadcastEnvelope {
  instanceId: string;
  templateId: string;
  event: string;
  payload: unknown;
  at: string;
}

export class BroadcastHub extends Context.Tag("@twodb/toolkit/BroadcastHub")<BroadcastHub, BroadcastHubService>() {}

export interface BroadcastHubService {
  /** Live fan-out for the raw SSE route (per-connection filters applied there). */
  readonly subscribe: (listener: (msg: { event: string; payload: BroadcastEnvelope }) => void) => () => void;
  /**
   * The single fan-out path for connector broadcasts:
   *  1. insert into the broadcast log (backlog for events.list + SSE snapshot),
   *  2. publish `toolkit.connector.event` on the host event bus (cross-plugin, at-most-once),
   *  3. insert into every requested durable queue (broadcasts can drop, queues can't),
   *  4. push to live SSE subscribers.
   * Each leg is isolated by default: live fan-out/log failures are logged. A requested durable
   * queue insertion is different: failing it fails the publish so the poller retries the event.
   * `bestEffort` is reserved for legacy fire-and-forget callers.
   * under the caller's CurrentInvocation (handlers + poller both provide one).
   */
  readonly publish: (
    workspaceId: string,
    instanceId: string,
    event: string,
    payload: unknown,
    options?: { requireDurable?: boolean },
  ) => Effect.Effect<void, import("@twodb/plugin-protocol").HostError, CurrentInvocation>;
}

export const BroadcastHubLive = Layer.effect(
  BroadcastHub,
  Effect.gen(function* () {
    const repo = yield* ToolkitRepository;
    const client = yield* PluginClient;
    const subscribers = new Set<(msg: { event: string; payload: BroadcastEnvelope }) => void>();

    const publish: BroadcastHubService["publish"] = (workspaceId, instanceId, event, payload, options) =>
      Effect.gen(function* () {
        yield* options?.requireDurable
          ? repo.broadcasts.insert(workspaceId, instanceId, event, payload)
          : repo.broadcasts.insert(workspaceId, instanceId, event, payload).pipe(
              Effect.tapError((error) => Effect.logWarning("broadcast log insert failed", error)),
              Effect.ignore,
            );
        const instance = yield* repo.instances.get(workspaceId, instanceId).pipe(Effect.catchAll(() => Effect.succeed(undefined)));
        const envelope: BroadcastEnvelope = {
          instanceId,
          templateId: instance?.template_id ?? "unknown",
          event,
          payload,
          at: new Date().toISOString(),
        };
        yield* client.events.publish("toolkit.connector.event", { workspaceId, ...envelope }).pipe(
          Effect.tapError((error) => Effect.logWarning("event bus publish failed", error)),
          Effect.ignore,
        );
        const queues = yield* options?.requireDurable
          ? repo.queues.byInstance(instanceId)
          : repo.queues.byInstance(instanceId).pipe(Effect.catchAll(() => Effect.succeed([] as const)));
        for (const q of queues) {
          yield* options?.requireDurable
            ? repo.queues.insert(q.id, workspaceId, event, payload)
            : repo.queues.insert(q.id, workspaceId, event, payload).pipe(
                Effect.tapError((error) => Effect.logWarning(`queue insert failed (${q.name})`, error)),
                Effect.ignore,
              );
        }
        for (const sub of subscribers) {
          try {
            sub({ event, payload: envelope });
          } catch {
            /* subscriber gone */
          }
        }
      });

    return {
      publish,
      subscribe: (listener) => {
        subscribers.add(listener);
        return () => {
          subscribers.delete(listener);
        };
      },
    } satisfies BroadcastHubService;
  }),
);

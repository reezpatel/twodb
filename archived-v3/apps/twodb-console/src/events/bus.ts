import { Effect } from "effect";
import { HostError, PluginEvent, PluginManifest, canPublishTopic, matchesTopic, EventTopic, type PluginInvocation } from "@twodb/plugin-protocol";
import { Schema } from "effect";
import { randomId } from "../crypto.js";
import type { ConsoleDatabase } from "../db/schema.js";
import { requestContext, type InvocationSigner } from "../security/invocation.js";

type Invoke = (pluginId: string, invocation: PluginInvocation, method: string, payload: unknown) => Effect.Effect<unknown, HostError>;

const MAX_PAYLOAD_BYTES = 64 * 1024;

/**
 * Multicast event bus. A publisher needs `events.publish` and the exact topic in `permissions.publishes`; every other
 * active plugin whose `permissions.subscribes` matches the topic (exact, or `prefix.*`) receives it through its
 * `events.receive` method, scoped to the publisher's workspace (the event's workspace comes from the signed invocation,
 * never the payload). Delivery is asynchronous, at-most-once and per-subscriber isolated: a slow or failing subscriber
 * never affects the publisher or other subscribers. The publisher is excluded from its own events.
 */
export class EventBus {
  constructor(
    private readonly db: ConsoleDatabase,
    private readonly signer: InvocationSigner,
    private readonly invoke: Invoke,
  ) {}

  publish(
    invocation: PluginInvocation,
    source: PluginManifest,
    topic: string,
    payload: unknown,
  ): Effect.Effect<{ id: string; subscribers: number }, HostError> {
    return Effect.gen(this, function* () {
      if (!Schema.is(EventTopic)(topic)) return yield* new HostError({ code: "invalid_topic", message: "Invalid event topic", retryable: false });
      if (!canPublishTopic(source, topic))
        return yield* new HostError({ code: "permission_denied", message: `Not allowed to publish ${topic}`, retryable: false });
      let size: number;
      try {
        size = Buffer.byteLength(JSON.stringify(payload ?? null));
      } catch {
        return yield* new HostError({ code: "invalid_payload", message: "Event payload must be JSON", retryable: false });
      }
      if (size > MAX_PAYLOAD_BYTES) return yield* new HostError({ code: "payload_too_large", message: "Event payload exceeds 64 KiB", retryable: false });

      const rows = yield* Effect.tryPromise({
        try: () => this.db.selectFrom("installed_plugin").select(["id", "manifest_json"]).where("status", "=", "active").where("id", "!=", source.id).execute(),
        catch: () => new HostError({ code: "event_bus_unavailable", message: "Event bus is unavailable", retryable: true }),
      });
      const subscribers = rows.filter((row) => {
        try {
          const subscribes = (JSON.parse(row.manifest_json) as { permissions?: { subscribes?: string[] } }).permissions?.subscribes ?? [];
          return subscribes.some((subscription) => matchesTopic(subscription, topic));
        } catch {
          return false;
        }
      });
      const event = new PluginEvent({
        id: randomId(),
        topic,
        sourcePluginId: source.id,
        workspaceId: invocation.actor.workspaceId,
        at: new Date().toISOString(),
        payload: payload ?? null,
      });
      for (const subscriber of subscribers) {
        const delivery = this.signer.issue(requestContext({ kind: "system", userId: null, workspaceId: event.workspaceId, targetPluginId: subscriber.id }));
        void Effect.runPromise(this.invoke(subscriber.id, delivery, "events.receive", event)).catch((error: unknown) => {
          // A subscriber without an events.receive handler is a configuration issue, not a delivery failure worth logging loudly.
          const code = (error as { code?: string })?.code;
          if (code !== "method_not_found") console.warn(`[event-bus] ${topic} -> ${subscriber.id} failed: ${code ?? "error"}`);
        });
      }
      return { id: event.id, subscribers: subscribers.length };
    });
  }
}

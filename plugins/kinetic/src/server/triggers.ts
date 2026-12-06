import { Effect } from "effect";
import { PluginDatabase, type PluginDatabase as Sql } from "@twodb/plugin-sdk/server";
import { cronMatches } from "./definition.js";
import * as repo from "./repository.js";
import * as clients from "./clients.js";
import type { Executor } from "./executor.js";

/**
 * Trigger poller (ported from apps/twoloop/src/triggers.ts).
 *
 * A leased tick over every enabled published workflow:
 *  - cron triggers fire when the (truncated) current minute matches the five-field expression in its timezone,
 *    deduplicated by `cron:<workflow>:<version>:<minute>`;
 *  - connector_event triggers claim items off their toolkit queue (lease/ack/nack) and start one
 *    deduplicated execution per item — ack happens only after the execution row is durable.
 *
 * The lease (`poller_heartbeat`) guarantees a single ticking process even if the plugin is deployed twice.
 * Bridge invocations come from the executor's `invocationFor` (exposed through `invocations` below).
 */

const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect) as Promise<A>;

export type InvocationFor = (workspaceId: string) => import("@twodb/plugin-protocol").PluginInvocation;

export async function triggerTick(sql: Sql, executor: Executor, invocationFor?: InvocationFor): Promise<void> {
  const leased = await run(repo.poller.tryLease(sql, 1500)).catch(() => false);
  if (!leased) return;
  const published = await run(repo.enabledPublished(sql)).catch(() => []);
  for (const { row: workflow, definition } of published) {
    for (const trigger of definition.nodes.filter((n) => n.type === "trigger")) {
      if (trigger.config.kind === "cron") {
        const date = new Date();
        date.setSeconds(0, 0);
        try {
          if (cronMatches(trigger.config.expression, date, trigger.config.timezone ?? "UTC")) {
            const scheduledAt = date.toISOString();
            await executor.createExecution(
              workflow,
              definition,
              { type: "cron", scheduledAt, timezone: trigger.config.timezone ?? "UTC" },
              trigger.config.input ?? null,
              { version: definition.version ?? workflow.published_version!, dedupeKey: `cron:${workflow.id}:${definition.version}:${scheduledAt}` },
            );
          }
        } catch (e) {
          console.warn(`[kinetic] cron ${workflow.name}:`, (e as Error).message);
        }
      }
      if (trigger.config.kind === "connector_event" && invocationFor) {
        const queueName = trigger.config.queueName ?? `kinetic_${trigger.id.replace(/[^\w-]/g, "")}`;
        try {
          const inv = invocationFor(workflow.workspace_id);
          await clients.ensureQueue(inv, trigger.config.instanceId, queueName);
          const items = await clients.claimQueueItems(inv, trigger.config.instanceId, queueName);
          for (const item of items) {
            if (trigger.config.event && item.event !== trigger.config.event) {
              await clients.ackQueueItem(inv, trigger.config.instanceId, queueName, item);
              continue;
            }
            try {
              await executor.createExecution(
                workflow,
                definition,
                {
                  type: "connector_event",
                  instanceId: trigger.config.instanceId,
                  queueItemId: item.id,
                  event: item.event,
                  payload: item.payload,
                  emittedAt: item.createdAt,
                },
                item.payload,
                { version: definition.version ?? workflow.published_version!, dedupeKey: `toolkit:${item.id}` },
              );
              await clients.ackQueueItem(inv, trigger.config.instanceId, queueName, item);
            } catch (e) {
              await clients.nackQueueItem(inv, trigger.config.instanceId, queueName, item);
              throw e;
            }
          }
        } catch (e) {
          console.warn(`[kinetic] connector trigger ${workflow.name}:`, (e as Error).message);
        }
      }
    }
  }
}

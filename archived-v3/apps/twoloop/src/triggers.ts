import type { Kysely } from "@twodb/core-data/db";
import type { TwoLoopDb, WorkflowRow } from "./db/schema.js";
import type { WorkflowExecutor } from "./executor.js";
import type { Integrations, WorkflowDefinition } from "./types.js";

function cronMatches(expression: string, date: Date, timezone: string): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    minute: "numeric",
    hour: "numeric",
    day: "numeric",
    month: "numeric",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const values = [
    Number(get("minute")),
    Number(get("hour")),
    Number(get("day")),
    Number(get("month")),
    ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
  ];
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return fields.every((field, i) =>
    field.split(",").some((part) => {
      const [range, stepRaw] = part.split("/");
      const step = Number(stepRaw ?? 1);
      if (!Number.isInteger(step) || step < 1) return false;
      if (range === "*") return values[i]! % step === 0;
      const [aRaw, bRaw] = range!.split("-");
      const a = Number(aRaw),
        b = bRaw === undefined ? a : Number(bRaw);
      return Number.isInteger(a) && Number.isInteger(b) && values[i]! >= a && values[i]! <= b && (values[i]! - a) % step === 0;
    }),
  );
}

export function startTriggers(db: Kysely<TwoLoopDb>, executor: WorkflowExecutor, integrations: Integrations) {
  let stopped = false,
    ticking = false;
  const tick = async () => {
    if (stopped || ticking) return;
    ticking = true;
    try {
      const workflows = await db.selectFrom("workflow").selectAll().where("enabled", "=", 1).where("published_version", "is not", null).execute();
      for (const workflow of workflows) {
        const version = await db
          .selectFrom("workflow_version")
          .selectAll()
          .where("workflow_id", "=", workflow.id)
          .where("version", "=", workflow.published_version!)
          .executeTakeFirst();
        if (!version) continue;
        const def = JSON.parse(version.definition_json) as WorkflowDefinition;
        for (const trigger of def.nodes.filter((n) => n.type === "trigger")) {
          if (trigger.config.kind === "cron") {
            const date = new Date();
            date.setSeconds(0, 0);
            try {
              if (cronMatches(trigger.config.expression, date, trigger.config.timezone ?? "UTC")) {
                const scheduledAt = date.toISOString();
                await executor.createExecution(
                  workflow,
                  def,
                  { type: "cron", scheduledAt, timezone: trigger.config.timezone ?? "UTC" },
                  trigger.config.input ?? null,
                  { version: version.version, dedupeKey: `cron:${workflow.id}:${version.version}:${scheduledAt}` },
                );
              }
            } catch (e) {
              console.warn(`[twoloop] cron ${workflow.name}:`, (e as Error).message);
            }
          }
          if (trigger.config.kind === "connector_event") {
            const queueName = trigger.config.queueName ?? `twoloop_${trigger.id.replace(/[^\w-]/g, "")}`;
            const ctx = { workspaceId: workflow.workspace_id, spaceId: workflow.space_id };
            try {
              await integrations.call("toolkit", "/api/queues", ctx, { method: "POST", body: { instanceId: trigger.config.instanceId, name: queueName } });
              for (let count = 0; count < 10; count++) {
                const claimed = await integrations.call(
                  "toolkit",
                  `/api/queues/${encodeURIComponent(trigger.config.instanceId)}/${encodeURIComponent(queueName)}/claim`,
                  ctx,
                  { method: "POST", body: { leaseMs: 60_000 } },
                );
                if (claimed.status >= 400 || !claimed.body.item) break;
                const item = claimed.body.item;
                if (trigger.config.event && item.event !== trigger.config.event) {
                  await integrations.call("toolkit", `/api/queues/${encodeURIComponent(trigger.config.instanceId)}/${encodeURIComponent(queueName)}/ack`, ctx, {
                    method: "POST",
                    body: { itemId: item.id, leaseToken: item.leaseToken },
                  });
                  continue;
                }
                try {
                  await executor.createExecution(
                    workflow,
                    def,
                    {
                      type: "connector_event",
                      instanceId: trigger.config.instanceId,
                      queueItemId: item.id,
                      event: item.event,
                      payload: item.payload,
                      emittedAt: item.createdAt,
                    },
                    item.payload,
                    { version: version.version, dedupeKey: `toolkit:${item.id}` },
                  );
                  const ack = await integrations.call(
                    "toolkit",
                    `/api/queues/${encodeURIComponent(trigger.config.instanceId)}/${encodeURIComponent(queueName)}/ack`,
                    ctx,
                    { method: "POST", body: { itemId: item.id, leaseToken: item.leaseToken } },
                  );
                  if (ack.status >= 400) throw new Error(ack.body?.error ?? `Queue ack ${ack.status}`);
                } catch (e) {
                  await integrations
                    .call("toolkit", `/api/queues/${encodeURIComponent(trigger.config.instanceId)}/${encodeURIComponent(queueName)}/nack`, ctx, {
                      method: "POST",
                      body: { itemId: item.id, leaseToken: item.leaseToken },
                    })
                    .catch(() => undefined);
                  throw e;
                }
              }
            } catch (e) {
              console.warn(`[twoloop] connector trigger ${workflow.name}:`, (e as Error).message);
            }
          }
        }
      }
    } finally {
      ticking = false;
    }
  };
  const timer = setInterval(() => void tick(), 2000);
  timer.unref();
  void tick();
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}

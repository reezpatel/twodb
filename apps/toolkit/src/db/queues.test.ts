import { test } from "node:test";
import assert from "node:assert/strict";
import { createPgDb } from "@twodb/core-data/db";
import { sql } from "kysely";
import { applySchema, type ToolkitDb } from "./schema.js";
import { createToolkitRepo } from "./repository.js";

const connectionString = process.env.TOOLKIT_TEST_DATABASE_URL;

test("leased queue lifecycle, expiry, and concurrent claims", { skip: !connectionString }, async () => {
  const db = createPgDb<ToolkitDb>({ connectionString: connectionString!, schema: "toolkit" });
  const suffix = crypto.randomUUID();
  const workspaceId = `test-${suffix}`;
  const instanceId = `instance-${suffix}`;
  const queueName = `queue-${suffix}`;
  try {
    await applySchema(db);
    const repo = createToolkitRepo(db, "test-key");
    const queue = await repo.queues.create(workspaceId, instanceId, queueName, null);
    await repo.queues.insert(queue.id, workspaceId, "first", { n: 1 });
    await repo.queues.insert(queue.id, workspaceId, "second", { n: 2 });

    const claims = await Promise.all(Array.from({ length: 8 }, () => repo.queues.claim(queue.id, 30_000)));
    const claimed = claims.filter((item) => item !== undefined);
    assert.equal(claimed.length, 2);
    assert.equal(new Set(claimed.map((item) => item.id)).size, 2);
    assert.equal(claimed[0].event, "first");
    assert.ok(claimed.every((item) => item.status === "processing" && item.attempts === 1 && item.lease_token));
    assert.equal(await repo.queues.claim(queue.id, 30_000), undefined);

    const first = claimed[0];
    const heartbeat = await repo.queues.heartbeat(queue.id, first.id, first.lease_token!, 60_000);
    assert.ok(heartbeat && new Date(heartbeat.lease_expires_at!) > new Date(first.lease_expires_at!));
    assert.equal(await repo.queues.heartbeat(queue.id, first.id, "wrong-token", 60_000), undefined);

    const nacked = await repo.queues.nack(queue.id, first.id, first.lease_token!);
    assert.equal(nacked?.status, "pending");
    assert.equal(nacked?.lease_token, null);
    assert.equal(await repo.queues.ack(queue.id, first.id, first.lease_token!), false);

    const reclaimed = await repo.queues.claim(queue.id, 30_000);
    assert.equal(reclaimed?.id, first.id);
    assert.equal(reclaimed?.attempts, 2);
    assert.equal(await repo.queues.ack(queue.id, first.id, reclaimed!.lease_token!), true);
    assert.equal(await repo.queues.ack(queue.id, first.id, reclaimed!.lease_token!), false);

    const second = claimed[1];
    await sql`update event_queue_item set lease_expires_at = now() - interval '1 second' where id = ${second.id}`.execute(db);
    assert.equal(await repo.queues.ack(queue.id, second.id, second.lease_token!), false);
    const expired = await repo.queues.claim(queue.id, 30_000);
    assert.equal(expired?.id, second.id);
    assert.equal(expired?.attempts, 2);
    assert.notEqual(expired?.lease_token, second.lease_token);
    assert.equal(await repo.queues.ack(queue.id, second.id, second.lease_token!), false);
    assert.equal(await repo.queues.ack(queue.id, second.id, expired!.lease_token!), true);

    await repo.queues.insert(queue.id, workspaceId, "legacy", null);
    const legacy = await repo.queues.next(queue.id);
    assert.equal(legacy?.status, "delivered");
    assert.equal(legacy?.attempts, 0);
  } finally {
    await db.deleteFrom("event_queue_item").where("workspace_id", "=", workspaceId).execute();
    await db.deleteFrom("event_queue").where("workspace_id", "=", workspaceId).execute();
    await db.destroy();
  }
});


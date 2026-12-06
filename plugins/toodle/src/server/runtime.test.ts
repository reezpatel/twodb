// Integration test against a real PostgreSQL: TOODLE_TEST_PG=postgres://user@host:port/db tsx --test src/server/runtime.test.ts
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { PgClient } from "@effect/sql-pg";
import { Effect, Layer, Redacted } from "effect";
import { CurrentInvocation, HostError, PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { HubLive } from "./hub.js";
import { handlers } from "./handlers.js";
import { deliverDue, MAX_ATTEMPTS } from "./runtime.js";

const url = process.env.TOODLE_TEST_PG;
const schema = `it_toodle_${randomBytes(4).toString("hex")}`;

const inv = (kind: "user" | "plugin", opts: { userId?: string; pluginId?: string } = {}) =>
  ({
    caller: kind === "plugin" ? { kind: "plugin", pluginId: opts.pluginId ?? "decode" } : { kind: "host", pluginId: null },
    actor: { kind: "user", userId: opts.userId ?? "u1", workspaceId: "w1", spaceFilter: { kind: "all", ids: [] } },
  }) as never;

test("runtime bots: sync, DM → durable outbox → bridge, post/edit/hide ownership", { skip: !url }, async () => {
  const u = new URL(url!);
  const base = PgClient.layer({
    host: u.hostname,
    port: Number(u.port || 5432),
    database: u.pathname.slice(1),
    username: decodeURIComponent(u.username),
    password: u.password ? Redacted.make(decodeURIComponent(u.password)) : undefined,
    maxConnections: 1,
    transformQueryNames: undefined,
    onConnect: undefined,
  } as never) as Layer.Layer<PgClient.PgClient, never, never>;

  const bridged: Array<{ target: string; method: string; payload: any }> = [];
  let bridgeFails = false;
  const fakeClient = {
    bootstrap: { pluginId: "toodle", invocationKey: Buffer.alloc(32, 7).toString("base64url") },
    bridge: (target: string, method: string, payload: unknown) =>
      bridgeFails
        ? Effect.fail(new HostError({ code: "bridge_target_unavailable", message: "down", retryable: true }))
        : Effect.sync(() => (bridged.push({ target, method, payload: payload as any }), { ok: true })),
    notify: () => Effect.succeed({ id: "n" }),
  } as never;
  const layer = Layer.mergeAll(HubLive, Layer.succeed(PluginClient, fakeClient));

  const program = Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql.unsafe(`create schema ${schema}`);
    yield* sql.unsafe(`set search_path to ${schema}`);
    yield* runMigrations();
    const call = (method: string, input: unknown, invocation = inv("user")) =>
      (handlers as any)[method](input).pipe(Effect.provideService(CurrentInvocation, invocation)) as Effect.Effect<any, any>;

    // Bots may only be driven by a plugin caller.
    assert.equal((yield* Effect.either(call("runtime.bots.sync", { agentId: "a1", name: "coder", enabled: true })))._tag, "Left");

    const overview = yield* call("overview.get", {});
    const general = overview.channels[0];
    const synced = yield* call("runtime.bots.sync", { agentId: "a1", name: "coder", enabled: true }, inv("plugin"));
    assert.equal(synced.created, true);
    const again = yield* call("runtime.bots.sync", { agentId: "a1", name: "coder", enabled: true }, inv("plugin"));
    assert.deepEqual([again.id, again.created], [synced.id, false]);
    const botId = synced.id as string;

    // The bot auto-joined #general; a plain message does NOT trigger it, an @mention does.
    yield* call("messages.post", { channelId: general.id, text: "hello team" });
    assert.equal((yield* sql`select 1 from runtime_event`).length, 0);
    yield* call("messages.post", { channelId: general.id, text: "@coder please look" });
    yield* call("messages.post", { channelId: general.id, text: "@coder and also this" }); // debounced into the same event
    const pending = yield* sql<any>`select * from runtime_event`;
    assert.equal(pending.length, 1);
    assert.equal(pending[0].state, "pending");
    const payload = typeof pending[0].payload === "string" ? JSON.parse(pending[0].payload) : pending[0].payload;
    assert.equal(payload.agentId, "a1");
    assert.equal(payload.trigger.type, "message");
    assert.equal(payload.snapshot.length, 3);
    assert.equal(payload.eventId, pending[0].id);

    // Not due yet (debounce) → nothing delivered; make it due, then deliver.
    assert.equal(yield* deliverDue, 0);
    yield* sql`update runtime_event set next_attempt_at = now()`;
    assert.equal(yield* deliverDue, 1);
    assert.equal(bridged.length, 1);
    assert.equal(bridged[0]!.target, "decode");
    assert.equal(bridged[0]!.method, "collab.receive");
    assert.equal((yield* sql<any>`select state from runtime_event`)[0].state, "delivered");
    assert.equal(yield* deliverDue, 0); // delivered events are never pushed again

    // Bot replies (idempotent by id), with a rollback button; the person clicks → action event + inbox ack on delivery.
    const reply = yield* call(
      "runtime.messages.post",
      {
        botId,
        channelId: general.id,
        id: "01HZZZZZZZZZZZZZZZZZZZZZZ1",
        blocks: [
          { type: "markdown", text: "Working" },
          { type: "actions", elements: [{ type: "button", actionId: "go", text: "Go", value: "v" }] },
        ],
      },
      inv("plugin"),
    );
    assert.equal(reply.id, "01HZZZZZZZZZZZZZZZZZZZZZZ1");
    const dup = yield* call("runtime.messages.post", { botId, channelId: general.id, id: reply.id, text: "again" }, inv("plugin"));
    assert.equal(dup.text, reply.text); // retry returned the existing message
    yield* call("runtime.messages.edit", { botId, id: reply.id, text: "Done", blocks: [{ type: "markdown", text: "Done" }] }, inv("plugin"));
    // Another plugin can neither post as nor edit this bot.
    assert.equal(
      (yield* Effect.either(call("runtime.messages.post", { botId, channelId: general.id, text: "x" }, inv("plugin", { pluginId: "evil" }))))._tag,
      "Left",
    );

    // Hide from the user's second message onward → they are flagged and no longer listed.
    const msgs = yield* call("messages.list", { channelId: general.id });
    const second = msgs.messages.find((m: any) => m.text === "@coder and also this");
    const hidden = yield* call("runtime.messages.hide", { botId, channelId: general.id, fromMessageId: second.id }, inv("plugin"));
    assert.equal(hidden.hidden >= 2, true);
    const after = yield* call("messages.list", { channelId: general.id });
    assert.equal(
      after.messages.some((m: any) => m.id === reply.id),
      false,
    );

    // Button click on a (fresh) bot message → durable action event.
    const reply2 = yield* call(
      "runtime.messages.post",
      {
        botId,
        channelId: general.id,
        blocks: [{ type: "actions", elements: [{ type: "button", actionId: "go", text: "Go" }] }],
      },
      inv("plugin"),
    );
    const click = yield* call("messages.action", { id: reply2.id, actionId: "go" });
    const ev = (yield* sql<any>`select * from runtime_event where kind = 'action'`)[0];
    assert.equal(ev.message_action_id, click.id);
    assert.equal(yield* deliverDue, 1);
    assert.notEqual((yield* sql<any>`select acknowledged_at from message_action where id = ${click.id}`)[0].acknowledged_at, null);

    // Failing bridge → retry with backoff, then dead + the person is told. Never lost silently.
    bridgeFails = true;
    yield* call("messages.post", { channelId: general.id, text: "@coder still there?" });
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      yield* sql`update runtime_event set next_attempt_at = now() where state = 'pending'`;
      yield* deliverDue;
    }
    const dead = yield* sql<any>`select state, attempts from runtime_event where state = 'dead'`;
    assert.equal(dead.length, 1);
    const last = yield* call("messages.list", { channelId: general.id });
    assert.match(last.messages.at(-1).text, /couldn't be reached/);
  });

  await Effect.runPromise(
    Effect.scoped(program.pipe(Effect.provide(Layer.provideMerge(layer, base)), Effect.ensuring(Effect.promise(async () => undefined)))) as Effect.Effect<
      void,
      never,
      never
    >,
  );
});

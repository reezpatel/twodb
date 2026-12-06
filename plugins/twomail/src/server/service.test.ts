// Real PostgreSQL, fake mail transport: TWOMAIL_TEST_PG=postgres://user@host/db pnpm --filter @twodb/plugin-twomail test
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PgClient } from "@effect/sql-pg";
import { Context, Effect, Layer, Redacted } from "effect";
import { CurrentInvocation, PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import { PluginInvocation, SpaceFilter, WorkspaceActor } from "@twodb/plugin-protocol";
import { runMigrations } from "./migrations.js";
import { createMailPolicyStore, MailPolicyStore } from "./config.js";
import { MailProvider, type OutgoingMessage } from "./provider.js";
import { MailSecrets } from "./secrets.js";
import type { Connection, IncomingMessage } from "./domain.js";
import { handlers } from "./handlers.js";
import { mailError } from "./errors.js";

const url = process.env.TWOMAIL_TEST_PG;
const schema = `it_twomail_${randomBytes(4).toString("hex")}`;
const invocation = (workspaceId: string, spaceIds: readonly string[], allSpaces = false) =>
  new PluginInvocation({
    invocationId: randomUUID(),
    caller: { kind: "host", pluginId: null },
    actor: new WorkspaceActor({
      kind: "user",
      userId: "user-1",
      workspaceId,
      spaceFilter: allSpaces ? SpaceFilter.all : SpaceFilter.selected(spaceIds),
      authzVersion: "v1",
    }),
    delegationId: null,
    capabilities: [],
    deadline: new Date(Date.now() + 60_000).toISOString(),
    traceId: randomUUID(),
    targetPluginId: "twomail",
    proof: "unit-test",
  });

test("TwoMail service: encryption, scoping, inbox dedupe, concurrent idempotency and uncertain delivery", { skip: !url, timeout: 60_000 }, async () => {
  const parsed = new URL(url!);
  const database = PgClient.layer({
    host: parsed.hostname,
    port: Number(parsed.port || 5432),
    database: parsed.pathname.slice(1),
    username: decodeURIComponent(parsed.username),
    password: parsed.password ? Redacted.make(decodeURIComponent(parsed.password)) : undefined,
    maxConnections: 1,
  }) as Layer.Layer<PgClient.PgClient, never, never>;

  const sealed = new Map<string, string>();
  const secrets = Layer.succeed(MailSecrets, {
    seal: (connection: Connection) =>
      Effect.sync(() => {
        const ciphertext = Buffer.from(JSON.stringify(connection)).toString("base64url");
        sealed.set(ciphertext, ciphertext);
        return ciphertext;
      }),
    open: (ciphertext: string) =>
      Effect.suspend(() => {
        if (!sealed.has(ciphertext)) return Effect.fail(mailError("mail_credentials_invalid", "bad ciphertext"));
        return Effect.succeed({ connection: JSON.parse(Buffer.from(ciphertext, "base64url").toString()) as Connection, current: true });
      }),
  } satisfies Context.Tag.Service<MailSecrets>);

  let verified = 0;
  let sent = 0;
  let sentMessageId = "";
  let failSend = false;
  let sendDelay = 0;
  let allowHosts = true;
  const incoming: IncomingMessage = {
    providerId: "inbox:1:1",
    sender: "sender@example.com",
    recipient: "me@example.com",
    subject: "Test",
    text: "Plain text",
    date: new Date().toISOString(),
  };
  const provider = Layer.succeed(MailProvider, {
    authorize: (connection: Connection) =>
      allowHosts && [connection.imapHost, connection.smtpHost].every((host) => host === "mail.example.com")
        ? Effect.void
        : Effect.fail(mailError("mail_host_forbidden", "Mail host not allowed by operator")),
    verify: (connection: Connection) =>
      Effect.suspend(() => {
        if (![connection.imapHost, connection.smtpHost].every((host) => host === "mail.example.com"))
          return Effect.fail(mailError("mail_host_forbidden", "Mail host not allowed by operator"));
        return Effect.sync(() => {
          verified++;
        });
      }),
    inbox: () => Effect.succeed([incoming]),
    send: (_connection: Connection, message: OutgoingMessage) =>
      Effect.gen(function* () {
        sent++;
        sentMessageId = message.messageId;
        if (sendDelay) yield* Effect.sleep(sendDelay);
        if (failSend) return yield* mailError("mail_delivery_unknown", "uncertain", true);
      }),
  } satisfies Context.Tag.Service<MailProvider>);
  const host = Layer.succeed(PluginClient, {
    spaces: { validate: (spaceId: string) => Effect.succeed(spaceId === "s1") },
  } as unknown as Context.Tag.Service<PluginClient>);
  const policy = Layer.succeed(MailPolicyStore, createMailPolicyStore("/tmp", { allowedHosts: ["mail.example.com"] }));
  const layer = Layer.mergeAll(database, secrets, provider, host, policy);

  const program = Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql.unsafe(`create schema ${schema}`);
    yield* sql.unsafe(`set search_path to ${schema}`);
    yield* runMigrations();
    const call = <A = any>(method: keyof typeof handlers, input: unknown, workspaceId = "w1", spaces: readonly string[] = ["s1"], allSpaces = false) =>
      Effect.provideService(handlers[method](input) as Effect.Effect<A, any>, CurrentInvocation, invocation(workspaceId, spaces, allSpaces));

    const payload = {
      spaceId: "s1",
      name: "Mail",
      address: "ME@example.com",
      connection: { username: "me", password: "test-secret", imapHost: "mail.example.com", smtpHost: "mail.example.com" },
    };
    assert.equal((yield* Effect.flip(call("accounts.create", { ...payload, spaceId: "s2" }))).code, "space_forbidden");
    assert.equal(
      (yield* Effect.flip(call("accounts.create", { ...payload, connection: { ...payload.connection, imapHost: "localhost" } }))).code,
      "mail_host_forbidden",
    );
    assert.equal(verified, 0);

    const account = yield* call<any>("accounts.create", payload);
    assert.equal(account.address, "me@example.com");
    assert.ok(!("secretCiphertext" in account) && !("connection" in account));
    assert.equal(verified, 1);
    const stored = yield* sql<{ secret_ciphertext: string }>`select secret_ciphertext from mail_account where id = ${account.id}`;
    assert.ok(!stored[0]!.secret_ciphertext.includes("test-secret"));

    assert.equal((yield* call<any>("accounts.sync", { accountId: account.id })).imported, 1);
    assert.equal((yield* call<any>("accounts.sync", { accountId: account.id })).imported, 0);
    const inbox = yield* call<any[]>("messages.list", { accountId: account.id });
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].text, "Plain text");
    assert.ok(!("providerId" in inbox[0]) && !("workspaceId" in inbox[0]));

    const send = { accountId: account.id, requestId: randomUUID(), to: "recipient@example.com", subject: "Hello", text: "Test mail" };
    for (const actor of [
      { workspaceId: "w2", spaces: ["s1"] },
      { workspaceId: "w1", spaces: ["s2"] },
      { workspaceId: "w1", spaces: [] },
    ]) {
      assert.equal((yield* call<any[]>("accounts.list", {}, actor.workspaceId, actor.spaces)).length, 0);
      for (const [method, input] of [
        ["messages.list", { accountId: account.id }],
        ["accounts.sync", { accountId: account.id }],
        ["messages.send", send],
      ] as const) {
        assert.equal((yield* Effect.flip(call(method, input, actor.workspaceId, actor.spaces))).code, "not_found");
      }
    }

    const concurrent = yield* Effect.all([Effect.either(call("messages.send", send)), Effect.either(call("messages.send", send))], {
      concurrency: "unbounded",
    });
    assert.ok(concurrent.some((result) => result._tag === "Right"));
    assert.equal(sent, 1);
    assert.equal((yield* call<any>("messages.send", send)).status, "sent");
    const previousMessageId = sentMessageId;
    assert.equal((yield* call<any>("messages.send", { ...send, requestId: send.requestId.toUpperCase() })).status, "sent");
    assert.equal(sentMessageId, previousMessageId, "UUID case variants return the original row without another SMTP call");
    assert.equal(sent, 1);
    assert.equal((yield* Effect.flip(call("messages.send", { ...send, text: "different" }))).code, "request_id_conflict");

    failSend = true;
    const uncertain = { ...send, requestId: randomUUID() };
    assert.equal((yield* Effect.flip(call("messages.send", uncertain))).code, "mail_delivery_unknown");
    const failedRow = yield* sql<{
      status: string;
    }>`select status from mail_message where account_id = ${account.id} and provider_id = ${`send:${uncertain.requestId}`}`;
    assert.equal(failedRow[0]!.status, "unknown");
    assert.equal((yield* Effect.flip(call("messages.send", uncertain))).code, "delivery_pending_or_unknown");
    assert.equal(sent, 2);

    allowHosts = false;
    const beforeDenied = yield* sql<{ count: number }>`select count(*)::int as count from mail_message`;
    assert.equal((yield* Effect.flip(call("messages.send", { ...send, requestId: randomUUID() }, "w1", ["s1"], true))).code, "mail_host_forbidden");
    const afterDenied = yield* sql<{ count: number }>`select count(*)::int as count from mail_message`;
    assert.equal(afterDenied[0]!.count, beforeDenied[0]!.count, "a pre-network policy denial reserves no delivery row");
    assert.equal(sent, 2);

    // Even if the caller stops waiting, the uninterruptible SMTP/status section records one final outcome.
    allowHosts = true;
    failSend = false;
    sendDelay = 40;
    const delayed = { ...send, requestId: randomUUID() };
    const timedOut = yield* Effect.either(call("messages.send", delayed).pipe(Effect.timeout(1)));
    assert.equal(timedOut._tag, "Left");
    yield* Effect.sleep(80);
    const delayedRows = yield* sql<{
      status: string;
    }>`select status from mail_message where account_id = ${account.id} and provider_id = ${`send:${delayed.requestId}`}`;
    assert.equal(delayedRows[0]!.status, "sent");
    assert.equal(sent, 3);
    sendDelay = 0;

    assert.equal((yield* call<any[]>("accounts.list", {}, "w1", [], true)).length, 1);
    yield* sql.unsafe(`drop schema ${schema} cascade`);
  });

  await Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(layer))) as Effect.Effect<void, unknown, never>);
});

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { PgClient } from "@effect/sql-pg";
import { Context, Effect, Layer, Redacted } from "effect";
import { CurrentInvocation, PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import { PluginInvocation, SpaceFilter, WorkspaceActor } from "@twodb/plugin-protocol";
import { runMigrations } from "./migrations.js";
import { createMailPolicyStore, MailPolicyStore } from "./config.js";
import { ImapProvider } from "./providers/imap.js";
import { EngageSecrets } from "./secrets.js";
import { handlers } from "./handlers.js";
import { engageError } from "./errors.js";
import type { Connection, IncomingMessage } from "./domain.js";

const url = process.env.ENGAGE_TEST_PG;
const schema = `it_engage_${randomBytes(4).toString("hex")}`;
const invocation = (workspaceId: string, spaceIds: readonly string[], allSpaces = false, userId = "user-1") =>
  new PluginInvocation({
    invocationId: randomUUID(),
    caller: { kind: "host", pluginId: null },
    actor: new WorkspaceActor({
      kind: "user",
      userId,
      workspaceId,
      spaceFilter: allSpaces ? SpaceFilter.all : SpaceFilter.selected(spaceIds),
      authzVersion: "v1",
    }),
    delegationId: null,
    capabilities: [],
    deadline: new Date(Date.now() + 60_000).toISOString(),
    traceId: randomUUID(),
    targetPluginId: "engage",
    proof: "unit-test",
  });

test("Engage: encrypted IMAP account, dedupe, local folders, contacts and scope", { skip: !url, timeout: 60_000 }, async () => {
  const parsed = new URL(url!);
  const database = PgClient.layer({
    host: parsed.hostname,
    port: Number(parsed.port || 5432),
    database: parsed.pathname.slice(1),
    username: decodeURIComponent(parsed.username),
    password: parsed.password ? Redacted.make(decodeURIComponent(parsed.password)) : undefined,
    maxConnections: 1,
  }) as Layer.Layer<PgClient.PgClient, never, never>;
  const sealed = new Set<string>();
  const secrets = Layer.succeed(EngageSecrets, {
    seal: (value: unknown) =>
      Effect.sync(() => {
        const result = Buffer.from(JSON.stringify(value)).toString("base64url");
        sealed.add(result);
        return result;
      }),
    open: <T>(ciphertext: string) =>
      Effect.suspend(() =>
        sealed.has(ciphertext)
          ? Effect.succeed({ value: JSON.parse(Buffer.from(ciphertext, "base64url").toString()) as T, current: true })
          : Effect.fail(engageError("credentials_invalid", "bad ciphertext")),
      ),
  } satisfies Context.Tag.Service<EngageSecrets>);
  let verified = 0;
  const incoming: IncomingMessage = {
    providerId: "inbox:1:1",
    sender: "sender@example.com",
    recipients: "me@example.com",
    subject: "Test",
    text: "Plain text",
    date: new Date().toISOString(),
  };
  const provider = Layer.succeed(ImapProvider, {
    verify: (connection: Connection) =>
      connection.imapHost === "mail.example.com"
        ? Effect.sync(() => {
            verified++;
          })
        : Effect.fail(engageError("mail_host_forbidden", "denied")),
    inbox: () => Effect.succeed([incoming]),
  } satisfies Context.Tag.Service<ImapProvider>);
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
    const call = <A = any>(method: keyof typeof handlers, input: unknown, workspaceId = "w1", spaces: readonly string[] = ["s1"], allSpaces = false, userId = "user-1") =>
      Effect.provideService(handlers[method](input) as Effect.Effect<A, any>, CurrentInvocation, invocation(workspaceId, spaces, allSpaces, userId));
    const payload = {
      spaceId: "s1",
      name: "Mail",
      address: "ME@example.com",
      connection: { username: "me", password: "test-secret", imapHost: "mail.example.com" },
    };
    assert.equal((yield* Effect.flip(call("accounts.createTwodb", { ...payload, spaceId: "s2" }))).code, "space_forbidden");
    const account = yield* call<any>("accounts.createTwodb", payload);
    assert.equal(account.address, "me@example.com");
    assert.ok(!("secretCiphertext" in account) && !("connection" in account));
    assert.equal(verified, 1);
    const stored = yield* sql<{ secret_ciphertext: string }>`select secret_ciphertext from engage_account where id = ${account.id}`;
    assert.ok(!stored[0]!.secret_ciphertext.includes("test-secret"));

    assert.equal((yield* call<any>("mail.sync", { accountId: account.id })).imported, 1);
    assert.equal((yield* call<any>("mail.sync", { accountId: account.id })).updated, 1);
    const summaries = yield* call<any[]>("messages.list", { accountId: account.id });
    assert.equal(summaries.length, 1);
    assert.ok(!("text" in summaries[0]));
    const detail = yield* call<any>("messages.get", { accountId: account.id, messageId: summaries[0].id });
    assert.equal(detail.text, "Plain text");

    const folder = yield* call<any>("folders.create", { accountId: account.id, name: "Receipts" });
    yield* call("messages.moveLocal", { accountId: account.id, messageId: summaries[0].id, folderId: folder.id });
    yield* call("mail.sync", { accountId: account.id });
    assert.equal((yield* call<any[]>("messages.list", { accountId: account.id, folderId: folder.id })).length, 1);
    assert.equal((yield* call<any[]>("messages.list", { accountId: account.id })).length, 0);
    yield* call("folders.delete", { accountId: account.id, folderId: folder.id });
    assert.equal((yield* call<any[]>("messages.list", { accountId: account.id })).length, 1);

    const contact = yield* call<any>("contacts.create", { accountId: account.id, name: "Ada", email: "ADA@example.com", pinned: true });
    assert.equal(contact.email, "ada@example.com");
    assert.equal((yield* call<any[]>("contacts.list", { accountId: account.id, q: "ada" })).length, 1);
    assert.equal((yield* call<any>("contacts.update", { accountId: account.id, contactId: contact.id, company: "Example" })).company, "Example");
    assert.equal((yield* Effect.flip(call("contacts.create", { accountId: account.id, email: "ada@example.com" }))).code, "contact_email_conflict");

    for (const actor of [
      { workspaceId: "w2", spaces: ["s1"] },
      { workspaceId: "w1", spaces: ["s2"] },
      { workspaceId: "w1", spaces: [] },
    ]) {
      assert.equal((yield* call<any[]>("accounts.list", {}, actor.workspaceId, actor.spaces)).length, 0);
      for (const [method, input] of [
        ["messages.list", { accountId: account.id }],
        ["mail.sync", { accountId: account.id }],
        ["contacts.list", { accountId: account.id }],
      ] as const) {
        assert.equal((yield* Effect.flip(call(method, input, actor.workspaceId, actor.spaces))).code, "account_not_found");
      }
    }
    assert.equal((yield* call<any[]>("accounts.list", {}, "w1", [], true)).length, 1);
    // Per-user: another user in the same workspace and Space sees nothing, even with all-Spaces access.
    for (const allSpaces of [false, true]) {
      assert.equal((yield* call<any[]>("accounts.list", {}, "w1", ["s1"], allSpaces, "user-2")).length, 0);
      for (const [method, input] of [
        ["messages.list", { accountId: account.id }],
        ["mail.sync", { accountId: account.id }],
        ["contacts.list", { accountId: account.id }],
        ["accounts.disconnect", { accountId: account.id }],
      ] as const) {
        assert.equal((yield* Effect.flip(call(method, input, "w1", ["s1"], allSpaces, "user-2"))).code, "account_not_found");
      }
    }
    // Text messages: per user, the same in every Space, deduplicated, OTP detected.
    const sms = { messages: [
      { sender: "BANK", body: "Your verification code is 482913", receivedAt: "2025-01-01T10:00:00Z" },
      { sender: "Friend", body: "Lunch at 12345 Main St?", receivedAt: "2025-01-01T11:00:00Z" },
    ] };
    assert.deepEqual(yield* call("sms.ingest", sms), { imported: 2, duplicates: 0 });
    assert.deepEqual(yield* call("sms.ingest", sms), { imported: 0, duplicates: 2 });
    const inbox = yield* call<any[]>("sms.list", {}, "w1", ["s2"]);
    assert.equal(inbox.length, 2);
    assert.equal(inbox.find((m) => m.sender === "BANK").otpCode, "482913");
    assert.equal(inbox.find((m) => m.sender === "Friend").otpCode, null);
    assert.equal((yield* call<any[]>("sms.list", { view: "otp" })).length, 1);
    assert.equal((yield* call<any[]>("sms.list", { q: "lunch" })).length, 1);
    assert.equal((yield* call<any[]>("sms.list", {}, "w1", ["s1"], false, "user-2")).length, 0);
    assert.equal((yield* Effect.flip(call("sms.markSpam", { smsId: inbox[0].id, spam: true }, "w1", ["s1"], false, "user-2"))).code, "sms_not_found");
    yield* call("sms.markSpam", { smsId: inbox[0].id, spam: true });
    assert.equal((yield* call<any[]>("sms.list", { view: "spam" })).length, 1);
    assert.equal((yield* call<any[]>("sms.list", {})).length, 1);
    yield* call("sms.delete", { smsId: inbox[0].id });
    assert.equal((yield* Effect.flip(call("sms.delete", { smsId: inbox[0].id }))).code, "sms_not_found");
    yield* call("contacts.delete", { accountId: account.id, contactId: contact.id });
    yield* call("accounts.disconnect", { accountId: account.id });
    assert.equal((yield* call<any[]>("accounts.list", {})).length, 0);
    yield* sql.unsafe(`drop schema ${schema} cascade`);
  });
  await Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(layer))) as Effect.Effect<void, unknown, never>);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import { ConnectionInput, CreateAccountInput, ListMessagesInput, SendMessageInput } from "./domain.js";
import { decode } from "./errors.js";

const decodeSync = <A, I>(schema: Schema.Schema<A, I>, value: unknown) => Effect.runSync(Schema.decodeUnknown(schema)(value));
const connection = { username: "user", password: "secret", imapHost: "imap.example.com", smtpHost: "smtp.example.com" };

test("connection and pagination defaults match the legacy API", () => {
  const c = decodeSync(ConnectionInput, connection);
  assert.equal(c.imapPort, 993);
  assert.equal(c.smtpPort, 465);
  assert.equal(c.smtpSecure, true);
  const query = decodeSync(ListMessagesInput, { accountId: "account" });
  assert.deepEqual({ folder: query.folder, limit: query.limit, offset: query.offset }, { folder: "inbox", limit: 100, offset: 0 });
  assert.equal(decodeSync(ListMessagesInput, { accountId: "account", limit: "25", offset: "10" }).limit, 25);
  const account = decodeSync(CreateAccountInput, { spaceId: "space", name: " Personal ", address: "me@example.com", connection });
  assert.equal(account.name, "Personal");
});

test("mail input rejects header injection, invalid IDs, oversized pages, and empty bodies", async () => {
  const base = {
    accountId: "account",
    requestId: crypto.randomUUID(),
    to: "recipient@example.com",
    subject: "Hello",
    text: "Body",
  };
  assert.equal(decodeSync(SendMessageInput, base).requestId, base.requestId);
  assert.equal(decodeSync(SendMessageInput, { ...base, requestId: base.requestId.toUpperCase() }).requestId, base.requestId);
  for (const address of [
    "alice@example.com,bob@example.com",
    "alice@example.com;bob@example.com",
    "Alice <alice@example.com>",
    "alice@example.com\r\nBcc: bob@example.com",
  ]) {
    assert.throws(() => decodeSync(SendMessageInput, { ...base, to: address }));
    assert.throws(() => decodeSync(CreateAccountInput, { spaceId: "space", name: "Mail", address, connection }));
  }
  for (const input of [
    { ...base, requestId: "not-a-uuid" },
    { ...base, subject: "Bad\r\nBcc: victim@example.com" },
    { ...base, text: "" },
    { ...base, text: "x".repeat(100_001) },
  ]) {
    const error = await Effect.runPromise(Effect.flip(decode(SendMessageInput, input)));
    assert.equal(error.code, "invalid_input");
    assert.equal(error.message, "Invalid TwoMail input");
    assert.ok(!error.message.includes(JSON.stringify(input)));
  }
  await assert.rejects(Effect.runPromise(decode(ListMessagesInput, { accountId: "account", limit: 201 })));
});

test("credential-bearing validation errors never echo the password or connection record", async () => {
  const secret = "do-not-return-this-password";
  const error = await Effect.runPromise(
    Effect.flip(
      decode(CreateAccountInput, { spaceId: "space", name: "Mail", address: "me@example.com", connection: { ...connection, password: secret.repeat(200) } }),
    ),
  );
  assert.equal(error.code, "invalid_input");
  assert.ok(!error.message.includes(secret));
  assert.ok(!error.message.includes("imap.example.com"));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Effect, Layer, Schema } from "effect";
import { MailProvider, MailProviderLive } from "./provider.js";
import { assertHostsAllowed, createMailPolicyStore, loadMailPolicy, MailPolicyStore, normalizePolicy } from "./config.js";
import { ConnectionInput } from "./domain.js";

const connection = {
  username: "user",
  password: "secret",
  imapHost: "imap.example.com",
  imapPort: 993,
  smtpHost: "smtp.example.com",
  smtpPort: 465,
  smtpSecure: true,
};

test("operator policy is deny-by-default, exact, and case-insensitive", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twomail-policy-"));
  try {
    assert.deepEqual(await loadMailPolicy(dir), { allowedHosts: [] });
    assert.deepEqual(normalizePolicy({ allowedHosts: ["IMAP.Example.com", "imap.example.com", " smtp.example.com "] }), {
      allowedHosts: ["imap.example.com", "smtp.example.com"],
    });
    await fs.writeFile(path.join(dir, "mail-policy.json"), JSON.stringify({ allowedHosts: ["imap.example.com", "smtp.example.com"] }));
    assert.equal((await loadMailPolicy(dir)).allowedHosts.length, 2);
    assert.doesNotThrow(() => assertHostsAllowed(normalizePolicy({ allowedHosts: ["imap.example.com", "smtp.example.com"] }), connection));
    assert.throws(() => assertHostsAllowed(normalizePolicy({ allowedHosts: ["example.com"] }), connection));
    await fs.writeFile(path.join(dir, "mail-policy.json"), "not-json");
    await assert.rejects(loadMailPolicy(dir), /Invalid TwoMail operator policy/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a forbidden destination fails before any IMAP/SMTP network operation", async () => {
  const provider = MailProviderLive;
  const policyLayer = Layer.succeed(MailPolicyStore, createMailPolicyStore("/tmp", { allowedHosts: [] }));
  for (const operation of [
    provider.authorize(connection),
    provider.verify(connection),
    provider.inbox(connection),
    provider.send(connection, { from: "me@example.com", to: "you@example.com", subject: "", text: "hello", messageId: "<id@twomail.local>" }),
  ]) {
    const error = await Effect.runPromise(Effect.flip(Effect.provide(operation, policyLayer) as Effect.Effect<void, any>));
    assert.equal(error.code, "mail_host_forbidden");
    assert.equal(error.retryable, false);
  }
});

test("settings updates persist atomically and apply to subsequent provider calls", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twomail-settings-"));
  try {
    const store = createMailPolicyStore(dir, { allowedHosts: [] });
    const layer = Layer.succeed(MailPolicyStore, store);
    const run = <A>(effect: Effect.Effect<A, any, MailPolicyStore>) => Effect.runPromise(Effect.provide(effect, layer) as Effect.Effect<A, any>);
    assert.equal((await run(Effect.flip(MailProviderLive.authorize(connection)))).code, "mail_host_forbidden");
    const saved = await run(store.update({ allowedHosts: [" SMTP.example.com ", "smtp.example.com", "IMAP.example.com"] }));
    assert.deepEqual(saved, { allowedHosts: ["imap.example.com", "smtp.example.com"] });
    await run(MailProviderLive.authorize(connection));
    assert.deepEqual(await loadMailPolicy(dir), saved);
    const invalid = await run(Effect.flip(store.update({ allowedHosts: ["https://imap.example.com"] })));
    assert.equal(invalid.code, "invalid_input");
    assert.deepEqual(await loadMailPolicy(dir), saved);
    await run(store.update({ allowedHosts: [] }));
    assert.equal((await run(Effect.flip(MailProviderLive.authorize(connection)))).code, "mail_host_forbidden");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("connection defaults preserve implicit IMAP TLS and SMTP TLS", () => {
  const value = Effect.runSync(
    Schema.decodeUnknown(ConnectionInput)({
      username: "user",
      password: "secret",
      imapHost: "imap.example.com",
      smtpHost: "smtp.example.com",
    }),
  );
  assert.equal(value.imapPort, 993);
  assert.equal(value.smtpPort, 465);
  assert.equal(value.smtpSecure, true);
});

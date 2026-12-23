import { Context, Effect } from "effect";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { HostError } from "@twodb/plugin-sdk/server";
import { assertHostAllowed, MailPolicyStore } from "../config.js";
import type { Connection, IncomingMessage } from "../domain.js";
import { engageError } from "../errors.js";

export class ImapProvider extends Context.Tag("@twodb/engage/ImapProvider")<
  ImapProvider,
  {
    verify(connection: Connection): Effect.Effect<void, HostError, MailPolicyStore>;
    inbox(connection: Connection): Effect.Effect<IncomingMessage[], HostError, MailPolicyStore>;
  }
>() {}

async function withImap<T>(connection: Connection, run: (client: ImapFlow) => Promise<T>) {
  const client = new ImapFlow({
    host: connection.imapHost,
    port: connection.imapPort,
    secure: true,
    auth: { user: connection.username, pass: connection.password },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  client.on("error", () => {});
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
}

const authorize = Effect.gen(function* () {
  const policy = yield* (yield* MailPolicyStore).get();
  return (connection: Connection): Effect.Effect<void, HostError> =>
    Effect.suspend(() => {
      try {
        assertHostAllowed(policy, connection.imapHost);
        return Effect.void;
      } catch {
        return Effect.fail(engageError("mail_host_forbidden", "Mail host not allowed by operator"));
      }
    });
});
export const ImapProviderLive: Context.Tag.Service<ImapProvider> = {
  verify: (connection) =>
    Effect.flatMap(authorize, (check) =>
      Effect.zipRight(
        check(connection),
        Effect.tryPromise({
          try: () =>
            withImap(connection, async (client) => {
              await client.mailboxOpen("INBOX", { readOnly: true });
            }),
          catch: () => engageError("mail_verification_failed", "IMAP verification failed. Check host, credentials, and TLS.", true),
        }),
      ),
    ),
  inbox: (connection) =>
    Effect.flatMap(authorize, (check) =>
      Effect.zipRight(
        check(connection),
        Effect.tryPromise({
          try: () =>
            withImap(connection, async (client) => {
              const lock = await client.getMailboxLock("INBOX", { readOnly: true });
              try {
                const box = client.mailbox;
                if (!box || !box.exists) return [];
                const uids: number[] = [];
                for await (const item of client.fetch(`${Math.max(1, box.exists - 99)}:*`, { uid: true, size: true })) {
                  if ((item.size ?? Infinity) <= 2_000_000) uids.push(item.uid);
                }
                if (!uids.length) return [];
                const result: IncomingMessage[] = [];
                for await (const item of client.fetch(uids.join(","), { uid: true, source: true, internalDate: true }, { uid: true })) {
                  if (!item.source || item.source.length > 2_000_000) continue;
                  const parsed = await simpleParser(item.source, { skipHtmlToText: true, skipTextToHtml: true });
                  result.push({
                    providerId: `inbox:${box.uidValidity}:${item.uid}`,
                    sender: parsed.from?.text ?? "",
                    recipients: Array.isArray(parsed.to) ? parsed.to.map((entry) => entry.text).join(", ") : (parsed.to?.text ?? ""),
                    subject: parsed.subject ?? "(no subject)",
                    text: (parsed.text ?? "[HTML-only message; HTML rendering is not enabled]").slice(0, 100_000),
                    date: (parsed.date && Number.isFinite(parsed.date.getTime()) ? parsed.date : new Date()).toISOString(),
                  });
                }
                return result;
              } finally {
                lock.release();
              }
            }),
          catch: () => engageError("mail_sync_failed", "Inbox sync failed", true),
        }),
      ),
    ),
};

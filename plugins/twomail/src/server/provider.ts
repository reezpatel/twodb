import { Context, Effect } from "effect";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import type { HostError } from "@twodb/plugin-sdk/server";
import { assertHostsAllowed, MailPolicyStore } from "./config.js";
import type { Connection, IncomingMessage } from "./domain.js";
import { mailError } from "./errors.js";

export interface OutgoingMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  messageId: string;
}

export class MailProvider extends Context.Tag("@twodb/twomail/MailProvider")<
  MailProvider,
  {
    authorize(connection: Connection): Effect.Effect<void, HostError, MailPolicyStore>;
    verify(connection: Connection): Effect.Effect<void, HostError, MailPolicyStore>;
    inbox(connection: Connection): Effect.Effect<IncomingMessage[], HostError, MailPolicyStore>;
    send(connection: Connection, message: OutgoingMessage): Effect.Effect<void, HostError, MailPolicyStore>;
  }
>() {}

function transport(connection: Connection) {
  return nodemailer.createTransport({
    host: connection.smtpHost,
    port: connection.smtpPort,
    secure: connection.smtpSecure,
    requireTLS: true,
    auth: { user: connection.username, pass: connection.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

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
        assertHostsAllowed(policy, connection);
        return Effect.void;
      } catch {
        return Effect.fail(mailError("mail_host_forbidden", "Mail host not allowed by operator"));
      }
    });
});

const attempt = <A>(connection: Connection, failure: () => HostError, run: () => Promise<A>) =>
  Effect.flatMap(authorize, (check) => Effect.zipRight(check(connection), Effect.tryPromise({ try: run, catch: failure })));

/** ImapFlow/Nodemailer stay behind a small Effect service; all network entry points enforce operator policy. */
export const MailProviderLive: Context.Tag.Service<MailProvider> = {
  authorize: (connection) => Effect.flatMap(authorize, (check) => check(connection)),
  verify: (connection) =>
    attempt(
      connection,
      () => mailError("mail_verification_failed", "IMAP/SMTP verification failed. Check hosts, credentials, and TLS.", true),
      async () => {
        await withImap(connection, async (client) => {
          await client.mailboxOpen("INBOX", { readOnly: true });
        });
        const smtp = transport(connection);
        try {
          await smtp.verify();
        } finally {
          smtp.close();
        }
      },
    ),

  inbox: (connection) =>
    attempt(
      connection,
      () => mailError("mail_sync_failed", "Inbox sync failed", true),
      () =>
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
                recipient: Array.isArray(parsed.to) ? parsed.to.map((entry) => entry.text).join(", ") : (parsed.to?.text ?? ""),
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
    ),

  send: (connection, message) =>
    attempt(
      connection,
      () => mailError("mail_delivery_unknown", "Delivery could not be confirmed. Do not resend until checked; the server may have accepted it.", true),
      async () => {
        const smtp = transport(connection);
        try {
          const result = await smtp.sendMail(message);
          if (result.rejected.length || !result.accepted.length) throw new Error("Recipient not accepted");
        } finally {
          smtp.close();
        }
      },
    ),
};

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Context, Effect, Layer, Schema } from "effect";
import type { HostError } from "@twodb/plugin-sdk/server";
import { mailError } from "./errors.js";

const Host = Schema.Trim.pipe(
  Schema.minLength(1),
  Schema.maxLength(253),
  Schema.pattern(/^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/),
);
export const Policy = Schema.Struct({
  allowedHosts: Schema.optionalWith(Schema.Array(Host).pipe(Schema.maxItems(100)), { default: () => [] }),
});

export interface MailPolicy {
  /** Exact, lowercase DNS hostnames. Empty denies every outbound mail connection. */
  readonly allowedHosts: readonly string[];
}

export function normalizePolicy(input: unknown): MailPolicy {
  const decoded = Schema.decodeUnknownSync(Policy)(input ?? {});
  return { allowedHosts: [...new Set(decoded.allowedHosts.map((host) => host.toLowerCase()))].sort() };
}

export function hostsAllowed(policy: MailPolicy, connection: { imapHost: string; smtpHost: string }): boolean {
  return [connection.imapHost, connection.smtpHost].every((host) => policy.allowedHosts.includes(host.toLowerCase()));
}

export function assertHostsAllowed(policy: MailPolicy, connection: { imapHost: string; smtpHost: string }): void {
  if (!hostsAllowed(policy, connection)) throw new Error("Mail host not allowed by operator");
}

/**
 * Operator-owned, per-installation network policy. The worker environment is deliberately allowlisted,
 * so this file replaces the legacy TWOMAIL_ALLOWED_HOSTS environment variable.
 */
export class MailPolicyStore extends Context.Tag("@twodb/twomail/MailPolicyStore")<
  MailPolicyStore,
  {
    get(): Effect.Effect<MailPolicy>;
    update(input: unknown): Effect.Effect<MailPolicy, HostError>;
  }
>() {}

/** Reads always see the current policy; writes are serialized and atomically renamed into place. */
export function createMailPolicyStore(dataDir: string, initial?: MailPolicy): Context.Tag.Service<MailPolicyStore> {
  const file = path.join(dataDir, "mail-policy.json");
  let current = initial ?? { allowedHosts: [] };
  let writing = Promise.resolve();
  return {
    get: () => Effect.sync(() => current),
    update: (input) =>
      Effect.suspend(() => {
        let next: MailPolicy;
        try {
          next = normalizePolicy(input);
        } catch {
          return Effect.fail(mailError("invalid_input", "Allowed hosts must be valid DNS hostnames (maximum 100)"));
        }
        const write = async () => {
          const temporary = `${file}.${crypto.randomUUID()}.tmp`;
          const handle = await fs.open(temporary, "wx", 0o600);
          try {
            await handle.writeFile(`${JSON.stringify(next, null, 2)}\n`);
            await handle.sync();
          } finally {
            await handle.close();
          }
          try {
            await fs.rename(temporary, file);
            await fs.chmod(file, 0o600);
            current = next;
          } finally {
            await fs.rm(temporary, { force: true });
          }
        };
        const pending = writing.then(write, write);
        writing = pending.then(
          () => undefined,
          () => undefined,
        );
        return Effect.tryPromise({ try: () => pending, catch: () => mailError("mail_policy_write_failed", "Unable to save mail settings", true) }).pipe(
          Effect.map(() => next),
        );
      }),
  };
}

export const MailPolicyStoreLive = (dataDir: string, initial?: MailPolicy) => Layer.succeed(MailPolicyStore, createMailPolicyStore(dataDir, initial));

export async function loadMailPolicy(dataDir: string): Promise<MailPolicy> {
  const file = path.join(dataDir, "mail-policy.json");
  try {
    return normalizePolicy(JSON.parse(await fs.readFile(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { allowedHosts: [] };
    throw new Error(`Invalid TwoMail operator policy at ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

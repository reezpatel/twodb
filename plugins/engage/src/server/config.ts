import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Context, Effect, Layer, Schema } from "effect";
import { PluginClient, type HostError } from "@twodb/plugin-sdk/server";
import { engageError } from "./errors.js";

const Host = Schema.Trim.pipe(
  Schema.minLength(1),
  Schema.maxLength(253),
  Schema.pattern(/^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/),
);
export const Policy = Schema.Struct({ allowedHosts: Schema.optionalWith(Schema.Array(Host).pipe(Schema.maxItems(100)), { default: () => [] }) });
export interface MailPolicy {
  readonly allowedHosts: readonly string[];
}

export function normalizePolicy(input: unknown): MailPolicy {
  const decoded = Schema.decodeUnknownSync(Policy)(input ?? {});
  return { allowedHosts: [...new Set(decoded.allowedHosts.map((host) => host.toLowerCase()))].sort() };
}
export function assertHostAllowed(policy: MailPolicy, host: string): void {
  if (!policy.allowedHosts.includes(host.toLowerCase())) throw new Error("Mail host not allowed by operator");
}

export class MailPolicyStore extends Context.Tag("@twodb/engage/MailPolicyStore")<
  MailPolicyStore,
  {
    get(): Effect.Effect<MailPolicy>;
    update(input: unknown): Effect.Effect<MailPolicy, HostError>;
  }
>() {}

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
          return Effect.fail(engageError("invalid_input", "Allowed hosts must be valid DNS hostnames (maximum 100)"));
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
        return Effect.tryPromise({ try: () => pending, catch: () => engageError("mail_policy_write_failed", "Unable to save mail settings", true) }).pipe(
          Effect.map(() => next),
        );
      }),
  };
}
export const MailPolicyStoreLive = (dataDir: string, initial?: MailPolicy) => Layer.succeed(MailPolicyStore, createMailPolicyStore(dataDir, initial));
export async function loadMailPolicy(dataDir: string): Promise<MailPolicy> {
  try {
    return normalizePolicy(JSON.parse(await fs.readFile(path.join(dataDir, "mail-policy.json"), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { allowedHosts: [] };
    throw new Error(`Invalid Engage operator policy: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUrl: string;
}
export class EngageConfig extends Context.Tag("@twodb/engage/EngageConfig")<
  EngageConfig,
  {
    google(): Effect.Effect<GoogleConfig, HostError>;
    googleStatus(): Effect.Effect<{ clientId: string; redirectUrl: string; hasClientSecret: boolean; configured: boolean }, HostError>;
    updateGoogle(input: {
      clientId: string;
      clientSecret: string;
      redirectUrl: string;
    }): Effect.Effect<{ clientId: string; redirectUrl: string; hasClientSecret: boolean; configured: boolean }, HostError>;
  }
>() {}

/** OAuth client configuration lives in Console's plugin-scoped secure store, never in worker env or browser code. */
export const EngageConfigLive = Layer.effect(
  EngageConfig,
  Effect.map(PluginClient, (host) => {
    const read = Effect.all([host.secrets.get("google-client-id"), host.secrets.get("google-client-secret"), host.secrets.get("google-redirect-url")]);
    const status = Effect.map(read, ([clientId, clientSecret, configuredRedirect]) => {
      const redirectUrl = configuredRedirect || (host.bootstrap.site?.siteUrl ? `${host.bootstrap.site.siteUrl.replace(/\/$/, "")}/engage/oauth/callback` : "");
      return { clientId: clientId ?? "", redirectUrl, hasClientSecret: Boolean(clientSecret), configured: Boolean(clientId && clientSecret && redirectUrl) };
    });
    return {
      googleStatus: () => status.pipe(Effect.mapError(() => engageError("google_settings_unavailable", "Google settings are unavailable", true))),
      updateGoogle: (input) =>
        Effect.gen(function* () {
          yield* Effect.all([
            host.secrets.set("google-client-id", input.clientId),
            host.secrets.set("google-client-secret", input.clientSecret),
            host.secrets.set("google-redirect-url", input.redirectUrl),
          ]);
          return { clientId: input.clientId, redirectUrl: input.redirectUrl, hasClientSecret: true, configured: true };
        }).pipe(Effect.mapError(() => engageError("google_settings_write_failed", "Unable to save Google settings", true))),
      google: () =>
        Effect.gen(function* () {
          const [clientId, clientSecret, configuredRedirect] = yield* read;
          const redirectUrl =
            configuredRedirect || (host.bootstrap.site?.siteUrl ? `${host.bootstrap.site.siteUrl.replace(/\/$/, "")}/engage/oauth/callback` : "");
          if (!clientId || !clientSecret || !redirectUrl) return yield* engageError("google_not_configured", "Google OAuth is not configured by the operator");
          try {
            new URL(redirectUrl);
          } catch {
            return yield* engageError("google_not_configured", "Google OAuth is not configured by the operator");
          }
          return { clientId, clientSecret, redirectUrl };
        }).pipe(
          Effect.mapError((error) =>
            error instanceof Error && "code" in error ? error : engageError("google_not_configured", "Google OAuth is not configured by the operator"),
          ),
        ),
    };
  }),
);

import { Context, Effect, Layer } from "effect";
import { PluginClient, type HostError } from "@twodb/plugin-sdk/server";
import { ConnectionInput, type Connection } from "./domain.js";
import { decode, mailError } from "./errors.js";

const CONTEXT = "mail-account-v1";
const unavailable = () => mailError("mail_credential_store_unavailable", "Mail credential store is unavailable", true);

export class MailSecrets extends Context.Tag("@twodb/twomail/MailSecrets")<
  MailSecrets,
  {
    seal(connection: Connection): Effect.Effect<string, HostError>;
    open(ciphertext: string): Effect.Effect<{ connection: Connection; current: boolean }, HostError>;
  }
>() {}

export const MailSecretsLive = Layer.effect(
  MailSecrets,
  Effect.map(PluginClient, (host) => ({
    seal: (connection) => host.crypto.encrypt(JSON.stringify(connection), CONTEXT).pipe(Effect.mapError(unavailable)),
    open: (ciphertext) =>
      Effect.gen(function* () {
        const opened = yield* host.crypto.decrypt(ciphertext, CONTEXT).pipe(Effect.mapError(unavailable));
        const json = yield* Effect.try({
          try: () => JSON.parse(opened.plaintext) as unknown,
          catch: () => mailError("mail_credentials_invalid", "Stored mail credentials cannot be read"),
        });
        const connection = yield* decode(ConnectionInput, json).pipe(
          Effect.mapError(() => mailError("mail_credentials_invalid", "Stored mail credentials cannot be read")),
        );
        return { connection, current: opened.current };
      }),
  })),
);

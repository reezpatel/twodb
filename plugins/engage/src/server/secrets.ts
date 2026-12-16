import { Context, Effect, Layer } from "effect";
import { PluginClient, type HostError } from "@twodb/plugin-sdk/server";
import { engageError } from "./errors.js";

const unavailable = () => engageError("credential_store_unavailable", "Credential store is unavailable", true);
const invalid = () => engageError("credentials_invalid", "Stored account credentials cannot be read");

export class EngageSecrets extends Context.Tag("@twodb/engage/EngageSecrets")<
  EngageSecrets,
  {
    seal(value: unknown, context: string): Effect.Effect<string, HostError>;
    open<T>(ciphertext: string, context: string): Effect.Effect<{ value: T; current: boolean }, HostError>;
  }
>() {}

export const EngageSecretsLive = Layer.effect(
  EngageSecrets,
  Effect.map(PluginClient, (host) => ({
    seal: (value, context) => host.crypto.encrypt(JSON.stringify(value), context).pipe(Effect.mapError(unavailable)),
    open: <T>(ciphertext: string, context: string) =>
      Effect.gen(function* () {
        const opened = yield* host.crypto.decrypt(ciphertext, context).pipe(Effect.mapError(unavailable));
        return yield* Effect.try({
          try: () => ({ value: JSON.parse(opened.plaintext) as T, current: opened.current }),
          catch: invalid,
        });
      }),
  })),
);

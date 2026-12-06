import { Context, Effect, Layer } from "effect";
import { PluginClient, type HostError } from "@twodb/plugin-sdk/server";

/**
 * Provider credentials are encrypted by the console's secure store (`PluginClient.crypto`): the keys live in
 * twodb-console, are bound to this plugin + context, and rotate centrally — this plugin holds only ciphertext.
 * `current: false` on decrypt means the console rotated keys since the value was written; callers re-encrypt.
 */
export class Crypto extends Context.Tag("@twodb/two-router/Crypto")<
  Crypto,
  {
    encrypt(plaintext: string): Effect.Effect<string, HostError>;
    decrypt(ciphertext: string): Effect.Effect<{ plaintext: string; current: boolean }, HostError>;
  }
>() {}

const CONTEXT = "llm_connection";

export const CryptoLive = Layer.effect(
  Crypto,
  Effect.map(PluginClient, (host) => ({
    encrypt: (plaintext: string) => host.crypto.encrypt(plaintext, CONTEXT),
    decrypt: (ciphertext: string) => host.crypto.decrypt(ciphertext, CONTEXT),
  })),
);

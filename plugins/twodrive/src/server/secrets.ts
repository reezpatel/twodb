import { createHash, randomBytes } from "node:crypto";
import { Effect, Layer } from "effect";
import type { HostError } from "@twodb/plugin-protocol";
import { PluginClient } from "@twodb/plugin-sdk/server";

/**
 * Backend secrets (the S3 secretAccessKey) are stored encrypted inside `backend.config` using the host's
 * envelope encryption (`PluginClient.crypto`, keys never leave the console). Requires the `secrets.plugin`
 * capability. Context binds the ciphertext to the backend so a copied blob can't be re-used elsewhere.
 */
export class Secrets extends Effect.Tag("@twodb/plugin-twodrive/Secrets")<
  Secrets,
  {
    /** `context` is bound into the ciphertext (AAD): the caller passes the backend id; decrypt must pass the same. */
    encrypt(plaintext: string, context: string): Effect.Effect<string, HostError>;
    decrypt(ciphertext: string, context: string): Effect.Effect<string, HostError>;
  }
>() {}

export const secretsLayer = Layer.effect(
  Secrets,
  Effect.gen(function* () {
    const client = yield* PluginClient;
    return {
      encrypt: (plaintext, context) => client.crypto.encrypt(plaintext, context),
      decrypt: (ciphertext, context) => Effect.map(client.crypto.decrypt(ciphertext, context), (result) => result.plaintext),
    };
  }),
);

export const sha256Hex = (input: string | Uint8Array): string => createHash("sha256").update(input).digest("hex");

export const randomSecret = (bytes = 24): string => randomBytes(bytes).toString("base64url");

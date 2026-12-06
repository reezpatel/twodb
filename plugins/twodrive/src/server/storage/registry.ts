import { Effect, Schema } from "effect";
import type { HostError } from "@twodb/plugin-protocol";
import { badRequest } from "../errors.js";
import { Secrets } from "../secrets.js";
import { createLocalDriver, createS3Driver, type StorageDriver } from "./driver.js";

// Backend config validation + a driver cache. Secrets inside `config` (the S3 secretAccessKey) are stored
// encrypted; they are decrypted only when a driver is built and never cached in plaintext beyond the client.

export class S3Config extends Schema.Class<S3Config>("S3Config")({
  endpoint: Schema.String.pipe(Schema.minLength(1)),
  region: Schema.optionalWith(Schema.String, { default: () => "us-east-1" }),
  bucket: Schema.String.pipe(Schema.minLength(1)),
  accessKeyId: Schema.String.pipe(Schema.minLength(1)),
  /** Stored encrypted (host envelope encryption); plaintext only in memory. */
  secretAccessKey: Schema.String.pipe(Schema.minLength(1)),
  forcePathStyle: Schema.optionalWith(Schema.Boolean, { default: () => true }),
}) {}

export class LocalConfig extends Schema.Class<LocalConfig>("LocalConfig")({
  rootPath: Schema.String.pipe(Schema.minLength(1)),
}) {}

const decodeOr400 = <A, I>(schema: Schema.Schema<A, I>, input: unknown, what: string) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError(() => badRequest("invalid_input", `invalid ${what} config`)));

/** Validates a plaintext backend config; returns a ready-to-use driver (no cache). */
/** Validates a plaintext backend config; returns a ready-to-use driver (uncached — `test` flows) plus its disposer. */
export const driverFromRawConfig = (
  type: "s3" | "local",
  raw: Record<string, unknown>,
): Effect.Effect<{ driver: StorageDriver; destroy: () => void }, HostError> =>
  type === "s3"
    ? Effect.map(decodeOr400(S3Config, raw, "s3"), createS3Driver)
    : Effect.map(decodeOr400(LocalConfig, raw, "local"), (cfg) => ({ driver: createLocalDriver(cfg), destroy: () => undefined }));

/** Public (non-secret) part of an S3 config — what the edit form and API echo back. */
export const publicConfigOf = (type: "s3" | "local", config: Record<string, unknown>): Record<string, unknown> => {
  if (type === "s3") {
    const { secretAccessKey: _secret, ...rest } = config;
    return rest;
  }
  return config;
};

export interface EncryptedConfig {
  config: Record<string, unknown>;
}

/** Encrypts `secretAccessKey` (if present) for storage; the ciphertext is bound (AAD) to `backend:<backendId>`. */
export const encryptConfig = (config: Record<string, unknown>, backendId: string): Effect.Effect<Record<string, unknown>, HostError, Secrets> =>
  Effect.gen(function* () {
    const secrets = yield* Secrets;
    const out = { ...config };
    const secret = out.secretAccessKey;
    if (typeof secret === "string" && secret) out.secretAccessKey = yield* secrets.encrypt(secret, `backend:${backendId}`);
    return out;
  });

/** Decrypts the stored config (no-op when nothing is encrypted). */
export const decryptConfig = (config: Record<string, unknown>, backendId: string): Effect.Effect<Record<string, unknown>, HostError, Secrets> =>
  Effect.gen(function* () {
    const secrets = yield* Secrets;
    const out = { ...config };
    const secret = out.secretAccessKey;
    if (typeof secret === "string" && secret) out.secretAccessKey = yield* secrets.decrypt(secret, `backend:${backendId}`);
    return out;
  });

// --- driver cache ---------------------------------------------------------------------------------------------

/** One driver per backend, rebuilt when its (encrypted) config changes — driver creation opens sockets, so avoid it per call. */
const cache = new Map<string, { key: string; driver: StorageDriver; destroy: () => void }>();

/** Builds a driver for a stored backend row; rebuilt only when its (encrypted) config changes. */
export function driverFor(backend: { id: string; type: string; config: Record<string, unknown> }): Effect.Effect<StorageDriver, HostError, Secrets> {
  const key = JSON.stringify([backend.type, backend.config]);
  const hit = cache.get(backend.id);
  if (hit && hit.key === key) return Effect.succeed(hit.driver);
  return Effect.gen(function* () {
    const plaintext = yield* decryptConfig(backend.config, backend.id);
    const built = yield* driverFromRawConfig(backend.type as "s3" | "local", plaintext);
    hit?.destroy();
    cache.set(backend.id, { key, ...built });
    return built.driver;
  });
}

/** Evicts a backend's cached driver (called after updates / deletes so the next call rebuilds it). */
export const invalidateDriver = (backendId: string) =>
  Effect.sync(() => {
    const hit = cache.get(backendId);
    hit?.destroy();
    cache.delete(backendId);
  });

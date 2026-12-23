import { Effect, Schema } from "effect";
import type { HostError, ObjectPage, PluginInvocation } from "@twodb/plugin-protocol";
import { CurrentInvocation, PluginClient, type PluginClientService } from "@twodb/plugin-sdk/server";
import { NodeStream } from "@effect/platform-node";
import { badRequest, fail } from "../errors.js";
import { Secrets } from "../secrets.js";
import { createLocalDriver, createS3Driver, type RawObject, type StorageDriver } from "./driver.js";

// Backend config validation + a driver cache. New S3 backends use the console's workspace-scoped object
// storage, just like other plugins. Existing manually configured S3 backends remain readable and keep their
// host-encrypted credentials so upgrading never moves their files to a different location.

export class S3Config extends Schema.Class<S3Config>("S3Config")({
  endpoint: Schema.String.pipe(Schema.minLength(1)),
  region: Schema.optionalWith(Schema.String, { default: () => "us-east-1" }),
  bucket: Schema.String.pipe(Schema.minLength(1)),
  accessKeyId: Schema.String.pipe(Schema.minLength(1)),
  /** Legacy external S3 only. Stored encrypted (host envelope encryption); plaintext only in memory. */
  secretAccessKey: Schema.String.pipe(Schema.minLength(1)),
  forcePathStyle: Schema.optionalWith(Schema.Boolean, { default: () => true }),
}) {}

export class ConsoleS3Config extends Schema.Class<ConsoleS3Config>("ConsoleS3Config")({
  provider: Schema.Literal("console"),
  /** Isolates multiple TwoDrive S3 backends inside the plugin's console-provided bucket. */
  backendId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128)),
}) {}

export class LocalConfig extends Schema.Class<LocalConfig>("LocalConfig")({
  rootPath: Schema.String.pipe(Schema.minLength(1)),
}) {}

export const consoleS3Config = (backendId: string): Record<string, unknown> => ({ provider: "console", backendId });
export const isConsoleS3Config = (config: Record<string, unknown>): boolean => config.provider === "console";

const decodeOr400 = <A, I>(schema: Schema.Schema<A, I>, input: unknown, what: string) =>
  Schema.decodeUnknown(schema)(input).pipe(Effect.mapError(() => badRequest("invalid_input", `invalid ${what} config`)));

/** Console-owned S3. The console supplies the bucket and credentials and scopes every key to workspace/plugin. */
const createConsoleS3Driver = (
  client: PluginClientService,
  invocation: PluginInvocation,
  backendId: string,
): { driver: StorageDriver; destroy: () => void } => {
  const root = `backends/${backendId}/`;
  const bind = <A, R>(effect: Effect.Effect<A, HostError, CurrentInvocation | R>): Effect.Effect<A, HostError, Exclude<R, CurrentInvocation>> =>
    Effect.provideService(effect, CurrentInvocation, invocation);
  const keyOf = (path: string) => root + path;
  const list: StorageDriver["list"] = (prefix) =>
    Effect.gen(function* () {
      const objects: RawObject[] = [];
      let cursor: string | null = null;
      do {
        const page: ObjectPage = yield* bind(client.storage.listPage(keyOf(prefix), { cursor, limit: 1000 }));
        for (const object of page.objects) {
          objects.push({ path: object.key, size: object.size, etag: object.etag?.replace(/"/g, "") });
        }
        cursor = page.nextCursor;
      } while (cursor !== null);
      return objects;
    });

  const driver: StorageDriver = {
    list,
    get: (key) =>
      Effect.map(bind(client.storage.get(keyOf(key))), (result) => ({
        body: Buffer.from(result.content),
        contentType: result.metadata.contentType,
      })),
    stream: (key) =>
      Effect.gen(function* () {
        const download = yield* bind(client.storage.getStream(keyOf(key)));
        // NodeStream.toReadable retains the storage stream's scope, so the console connection is closed by the caller.
        return yield* NodeStream.toReadable(download.stream);
      }),
    put: (key, data, contentType) => bind(client.storage.put(keyOf(key), data, contentType)).pipe(Effect.asVoid),
    del: (key) => bind(client.storage.delete(keyOf(key))),
    delPrefix: (prefix) =>
      Effect.flatMap(list(prefix), (objects) =>
        Effect.as(
          Effect.forEach(objects, (object) => bind(client.storage.delete(object.path)), { discard: true }),
          objects.length,
        ),
      ),
    test: () =>
      bind(client.storage.listPage(root, { limit: 1 })).pipe(
        Effect.asVoid,
        Effect.mapError(() => fail("backend_unreachable", "console object storage is unavailable", true)),
      ),
  };
  return { driver, destroy: () => undefined };
};

/** Validates a backend config and returns an uncached driver plus its disposer. */
export const driverFromRawConfig = (
  type: "s3" | "local",
  raw: Record<string, unknown>,
  backendId?: string,
): Effect.Effect<{ driver: StorageDriver; destroy: () => void }, HostError, PluginClient | CurrentInvocation> => {
  if (type === "local") {
    return Effect.map(decodeOr400(LocalConfig, raw, "local"), (cfg) => ({ driver: createLocalDriver(cfg), destroy: () => undefined }));
  }
  if (!isConsoleS3Config(raw)) {
    // Backward compatibility for backends created before console-managed S3 became the default.
    return Effect.map(decodeOr400(S3Config, raw, "s3"), createS3Driver);
  }
  return Effect.gen(function* () {
    const config = yield* decodeOr400(ConsoleS3Config, raw, "s3");
    if (!backendId || config.backendId !== backendId) return yield* badRequest("invalid_input", "invalid s3 config");
    const client = yield* PluginClient;
    const invocation = yield* CurrentInvocation;
    return createConsoleS3Driver(client, invocation, config.backendId);
  });
};

/** Public config is secret-free: managed S3 contains only routing metadata; legacy S3 drops its secret. */
export const publicConfigOf = (type: "s3" | "local", config: Record<string, unknown>): Record<string, unknown> => {
  if (type === "s3") {
    if (isConsoleS3Config(config)) return { provider: "console" };
    const { secretAccessKey: _secret, ...rest } = config;
    return rest;
  }
  return config;
};

/** Legacy S3 credentials are encrypted; console-managed and local configs have no backend secrets. */
export const encryptConfig = (config: Record<string, unknown>, backendId: string): Effect.Effect<Record<string, unknown>, HostError, Secrets> =>
  Effect.gen(function* () {
    const out = { ...config };
    const secret = out.secretAccessKey;
    if (typeof secret !== "string" || !secret) return out;
    const secrets = yield* Secrets;
    out.secretAccessKey = yield* secrets.encrypt(secret, `backend:${backendId}`);
    return out;
  });

/** Decrypts legacy stored credentials (no-op for console-managed and local configs). */
export const decryptConfig = (config: Record<string, unknown>, backendId: string): Effect.Effect<Record<string, unknown>, HostError, Secrets> =>
  Effect.gen(function* () {
    const out = { ...config };
    const secret = out.secretAccessKey;
    if (typeof secret !== "string" || !secret) return out;
    const secrets = yield* Secrets;
    out.secretAccessKey = yield* secrets.decrypt(secret, `backend:${backendId}`);
    return out;
  });

// --- driver cache ---------------------------------------------------------------------------------------------

/** Legacy/local drivers are cached by config. Console drivers bind the current invocation and are never cached. */
const cache = new Map<string, { key: string; driver: StorageDriver; destroy: () => void }>();

/** Builds a driver for a stored backend row. Legacy/local drivers rebuild only when their config changes. */
export function driverFor(backend: {
  id: string;
  type: string;
  config: Record<string, unknown>;
}): Effect.Effect<StorageDriver, HostError, Secrets | PluginClient | CurrentInvocation> {
  const key = JSON.stringify([backend.type, backend.config]);
  // Console object storage is invocation-scoped: never reuse a driver (and its workspace invocation) across calls.
  const hit = isConsoleS3Config(backend.config) ? undefined : cache.get(backend.id);
  if (hit && hit.key === key) return Effect.succeed(hit.driver);
  return Effect.gen(function* () {
    const plaintext = yield* decryptConfig(backend.config, backend.id);
    const built = yield* driverFromRawConfig(backend.type as "s3" | "local", plaintext, backend.id);
    if (isConsoleS3Config(backend.config)) return built.driver;
    hit?.destroy();
    cache.set(backend.id, { key, ...built });
    return built.driver;
  });
}

/** Evicts a legacy/manual backend's cached driver (called after updates / deletes). */
export const invalidateDriver = (backendId: string) =>
  Effect.sync(() => {
    const hit = cache.get(backendId);
    hit?.destroy();
    cache.delete(backendId);
  });

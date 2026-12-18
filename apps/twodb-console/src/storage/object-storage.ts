import { Effect, Layer } from "effect";
import { Transform, type Readable } from "node:stream";
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  DEFAULT_STORAGE_MAX_OBJECT_BYTES,
  DEFAULT_STORAGE_STREAM_CONCURRENCY,
  DEFAULT_STORAGE_STREAM_PART_SIZE,
  DEFAULT_STORAGE_STREAM_QUEUE_SIZE,
  HostError,
  ObjectMetadata,
  ObjectPage,
  PresignedOperation,
  PluginInvocation,
  PluginManifest,
} from "@twodb/plugin-protocol";
import type { ConsoleConfig } from "../config.js";
import { normalizeObjectKey, storagePrefix } from "./keys.js";
import { requireCapability } from "../security/policy.js";

export interface ObjectStorageLimits {
  readonly maxObjectBytes?: number;
  readonly partSize?: number;
  readonly queueSize?: number;
  readonly concurrency?: number;
}

export interface ObjectStream {
  readonly metadata: ObjectMetadata;
  readonly body: Readable;
}

const hostError = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });
const isHostError = (error: unknown): error is HostError =>
  error instanceof HostError ||
  (typeof error === "object" &&
    error !== null &&
    (error as any)._tag === "HostError" &&
    typeof (error as any).code === "string" &&
    typeof (error as any).message === "string");
const failed = (operation: string, error: unknown) => {
  if (isHostError(error)) return new HostError({ code: error.code, message: error.message, retryable: error.retryable });
  const status = (error as any)?.$metadata?.httpStatusCode;
  const name = (error as any)?.name;
  if (status === 404 || name === "NoSuchKey" || name === "NotFound") return hostError("storage_not_found", `${operation}: object not found`);
  return hostError("storage_failed", `${operation} failed: ${error instanceof Error ? error.message : String(error)}`, true);
};
const toMeta = (key: string, value: any) =>
  new ObjectMetadata({
    key,
    // Head/Get responses expose `ContentLength`, ListObjectsV2 entries expose `Size`.
    size: Number(value.size ?? value.ContentLength ?? value.Size ?? 0),
    contentType: value.contentType ?? value.ContentType ?? "application/octet-stream",
    etag: value.etag ?? value.ETag ?? null,
    lastModified: value.lastModified ?? value.LastModified?.toISOString?.() ?? null,
  });

function contentType(value: string): string {
  const result = value.trim();
  if (!result || result.length > 255 || !result.includes("/") || /[\u0000-\u001f\u007f]/.test(result)) {
    throw hostError("invalid_content_type", "A valid object content type is required");
  }
  return result;
}

function exactSize(value: number, maxObjectBytes: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > maxObjectBytes) {
    throw hostError("invalid_size", `Object size must be an integer between 0 and ${maxObjectBytes} bytes`);
  }
  return value;
}

function objectPrefix(value: string): string {
  if (!value) return "";
  const normalized = value.replace(/\\/g, "/");
  return normalizeObjectKey(normalized.endsWith("/") ? normalized.slice(0, -1) : normalized) + (normalized.endsWith("/") ? "/" : "");
}

export interface ObjectStorageService {
  /** Largest object a plugin may write through this service (`DEFAULT_STORAGE_MAX_OBJECT_BYTES` unless overridden). */
  readonly maxObjectBytes: number;
  put(invocation: PluginInvocation, manifest: PluginManifest, key: string, body: Uint8Array, contentType: string): Effect.Effect<ObjectMetadata, HostError>;
  /** Uploads through @aws-sdk/lib-storage without collecting the object in memory. */
  putStream(
    invocation: PluginInvocation,
    manifest: PluginManifest,
    key: string,
    body: NodeJS.ReadableStream,
    expectedSize: number,
    contentType: string,
  ): Effect.Effect<ObjectMetadata, HostError>;
  get(invocation: PluginInvocation, manifest: PluginManifest, key: string): Effect.Effect<{ metadata: ObjectMetadata; contentBase64: string }, HostError>;
  /** The returned Node stream owns the S3 response body and must be consumed or destroyed. */
  getStream(invocation: PluginInvocation, manifest: PluginManifest, key: string): Effect.Effect<ObjectStream, HostError>;
  list(invocation: PluginInvocation, manifest: PluginManifest, prefix: string, limit: number, cursor?: string | null): Effect.Effect<ObjectPage, HostError>;
  delete(invocation: PluginInvocation, manifest: PluginManifest, key: string): Effect.Effect<{ deleted: boolean }, HostError>;
  presign(
    invocation: PluginInvocation,
    manifest: PluginManifest,
    operation: "put" | "get",
    key: string,
    expiresInSeconds: number,
    contentType: string,
  ): Effect.Effect<PresignedOperation, HostError>;
}
export class ObjectStorage extends Effect.Tag("@twodb/console/ObjectStorage")<ObjectStorage, ObjectStorageService>() {}

export function objectStorageLayer(config: ConsoleConfig, limits: ObjectStorageLimits = {}): Layer.Layer<ObjectStorage> {
  const maxObjectBytes = limits.maxObjectBytes ?? DEFAULT_STORAGE_MAX_OBJECT_BYTES;
  const partSize = limits.partSize ?? DEFAULT_STORAGE_STREAM_PART_SIZE;
  const queueSize = limits.queueSize ?? DEFAULT_STORAGE_STREAM_QUEUE_SIZE;
  const concurrency = limits.concurrency ?? DEFAULT_STORAGE_STREAM_CONCURRENCY;
  if (!Number.isSafeInteger(maxObjectBytes) || maxObjectBytes < 0) throw new Error("Invalid storage maxObjectBytes");
  if (!Number.isSafeInteger(partSize) || partSize < 5 * 1024 * 1024) throw new Error("Storage partSize must be at least 5 MiB");
  if (!Number.isSafeInteger(queueSize) || queueSize < 1 || queueSize > 16) throw new Error("Storage queueSize must be between 1 and 16");
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error("Storage concurrency must be between 1 and 16");
  const client = new S3Client({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    forcePathStyle: config.s3.forcePathStyle,
    credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
  });
  // Presigned URLs are signed for the host of the client that produced them (SigV4 covers `host`), so they must be
  // minted by a client whose endpoint is the one clients can actually reach. All real I/O stays on `client`.
  // `publicEndpoint` defaults to `endpoint`: wherever clients reach storage where the console does, the same host is right.
  const presignClient = new S3Client({
    endpoint: (config.s3.publicEndpoint || config.s3.endpoint).replace(/\/+$/, ""),
    region: config.s3.region,
    // Path-style: `https://<public>/<bucket>/<key>`. Virtual-host style needs a wildcard cert one level deeper.
    forcePathStyle: true,
    credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
  });
  const root = (invocation: PluginInvocation) => storagePrefix(invocation.actor.workspaceId, invocation.caller.pluginId ?? "");
  const scoped = (invocation: PluginInvocation, key: string) => root(invocation) + normalizeObjectKey(key);
  const guard = (manifest: PluginManifest, permission: string): Effect.Effect<void, HostError> =>
    requireCapability(manifest, permission).pipe(Effect.mapError(() => hostError("permission_denied", `Missing ${permission}`)));
  const attempt = <A>(operation: string, fn: (signal: AbortSignal) => Promise<A>) => Effect.tryPromise({ try: fn, catch: (error) => failed(operation, error) });
  const validate = <A>(fn: () => A): Effect.Effect<A, HostError> =>
    Effect.try({
      try: fn,
      catch: (error) => (error instanceof HostError ? error : hostError("invalid_storage_request", error instanceof Error ? error.message : String(error))),
    });
  const service: ObjectStorageService = {
    maxObjectBytes,
    put: (invocation, manifest, key, body, type) =>
      Effect.gen(function* () {
        yield* guard(manifest, "storage.write");
        const size = yield* validate(() => exactSize(body.byteLength, maxObjectBytes));
        const objectType = yield* validate(() => contentType(type));
        const fullKey = yield* validate(() => scoped(invocation, key));
        const result = yield* attempt("put", (signal) =>
          client.send(new PutObjectCommand({ Bucket: config.s3.bucket, Key: fullKey, Body: body, ContentLength: size, ContentType: objectType }), {
            abortSignal: signal,
          }),
        );
        return toMeta(key, { ...result, ContentLength: size, ContentType: objectType });
      }),
    putStream: (invocation, manifest, key, body, expected, type) =>
      Effect.gen(function* () {
        yield* guard(manifest, "storage.write");
        const expectedSize = yield* validate(() => exactSize(expected, maxObjectBytes));
        const objectType = yield* validate(() => contentType(type));
        const fullKey = yield* validate(() => scoped(invocation, key));
        let received = 0;
        const counted = new Transform({
          transform(chunk: Buffer | Uint8Array, _encoding, callback) {
            received += chunk.byteLength;
            if (received > expectedSize) callback(hostError("size_mismatch", `Upload exceeds expectedSize (${expectedSize} bytes)`));
            else callback(null, chunk);
          },
          flush(callback) {
            callback(received === expectedSize ? undefined : hostError("size_mismatch", `Expected ${expectedSize} bytes but received ${received}`));
          },
        });
        const upload = new Upload({
          client,
          params: { Bucket: config.s3.bucket, Key: fullKey, Body: counted, ContentLength: expectedSize, ContentType: objectType },
          partSize,
          queueSize: Math.min(queueSize, concurrency),
          leavePartsOnError: false,
        });
        body.on("error", (error) => counted.destroy(error));
        body.pipe(counted);
        const result = yield* attempt("stream put", async (signal) => {
          const abort = () => {
            void upload.abort();
            counted.destroy();
          };
          signal.addEventListener("abort", abort, { once: true });
          try {
            const value = await upload.done();
            if (received !== expectedSize) {
              await upload.abort();
              // A one-part Upload uses PutObject; remove it if a short body reached S3.
              await client.send(new DeleteObjectCommand({ Bucket: config.s3.bucket, Key: fullKey })).catch(() => undefined);
              throw hostError("size_mismatch", `Expected ${expectedSize} bytes but received ${received}`);
            }
            return value;
          } catch (error) {
            await upload.abort();
            throw error;
          } finally {
            signal.removeEventListener("abort", abort);
            if (!counted.destroyed) counted.destroy();
          }
        });
        return toMeta(key, { ...result, ContentLength: expectedSize, ContentType: objectType });
      }),
    get: (invocation, manifest, key) =>
      Effect.gen(function* () {
        yield* guard(manifest, "storage.read");
        const fullKey = yield* validate(() => scoped(invocation, key));
        const result = yield* attempt("get", (signal) =>
          client.send(new GetObjectCommand({ Bucket: config.s3.bucket, Key: fullKey }), { abortSignal: signal }),
        );
        const bytes = yield* attempt("get body", () => result.Body!.transformToByteArray());
        return { metadata: toMeta(key, result), contentBase64: Buffer.from(bytes).toString("base64") };
      }),
    getStream: (invocation, manifest, key) =>
      Effect.gen(function* () {
        yield* guard(manifest, "storage.read");
        const fullKey = yield* validate(() => scoped(invocation, key));
        const result = yield* attempt("stream get", (signal) =>
          client.send(new GetObjectCommand({ Bucket: config.s3.bucket, Key: fullKey }), { abortSignal: signal }),
        );
        if (!result.Body) return yield* hostError("storage_empty_body", "Object storage returned no body", true);
        return { metadata: toMeta(key, result), body: result.Body as Readable };
      }),
    list: (invocation, manifest, prefix, limit, cursor = null) =>
      Effect.gen(function* () {
        yield* guard(manifest, "storage.read");
        const { base, fullPrefix } = yield* validate(() => {
          const base = root(invocation);
          return { base, fullPrefix: base + objectPrefix(prefix) };
        });
        const pageSize = Number.isSafeInteger(limit) ? Math.min(Math.max(1, limit), 1000) : 1000;
        const result = yield* attempt("list", (signal) =>
          client.send(new ListObjectsV2Command({ Bucket: config.s3.bucket, Prefix: fullPrefix, ContinuationToken: cursor ?? undefined, MaxKeys: pageSize }), {
            abortSignal: signal,
          }),
        );
        return new ObjectPage({
          objects: (result.Contents ?? []).map((entry) => toMeta(entry.Key!.slice(base.length), entry)),
          nextCursor: result.IsTruncated ? (result.NextContinuationToken ?? null) : null,
        });
      }),
    delete: (invocation, manifest, key) =>
      Effect.gen(function* () {
        yield* guard(manifest, "storage.delete");
        const fullKey = yield* validate(() => scoped(invocation, key));
        yield* attempt("delete", (signal) => client.send(new DeleteObjectCommand({ Bucket: config.s3.bucket, Key: fullKey }), { abortSignal: signal }));
        return { deleted: true };
      }),
    presign: (invocation, manifest, operation, key, expiresInSeconds, type) =>
      Effect.gen(function* () {
        yield* guard(manifest, operation === "put" ? "storage.write" : "storage.share");
        // GETs (attachment URLs) stay short — clients refresh them — and cap at an hour. A PUT must stay valid until the
        // last byte of a multi-gigabyte upload over a slow link arrives, so it may be asked for up to a day (the plugin's
        // reservation GC horizon). SigV4 presigned URLs are valid for at most 7 days.
        const requested = Number.isFinite(expiresInSeconds) ? Math.trunc(expiresInSeconds) : 900;
        const ceiling = operation === "put" ? 24 * 60 * 60 : 3600;
        const expires = Math.min(Math.max(15, requested), ceiling);
        const command = yield* validate(() =>
          operation === "put"
            ? new PutObjectCommand({ Bucket: config.s3.bucket, Key: scoped(invocation, key), ContentType: contentType(type) })
            : new GetObjectCommand({ Bucket: config.s3.bucket, Key: scoped(invocation, key) }),
        );
        const url = yield* attempt("presign", () => getSignedUrl(presignClient, command, { expiresIn: expires }));
        const headers: Readonly<Record<string, string>> = operation === "put" ? { "content-type": yield* validate(() => contentType(type)) } : {};
        return new PresignedOperation({
          method: operation === "put" ? "PUT" : "GET",
          url,
          expiresAt: new Date(Date.now() + expires * 1000).toISOString(),
          key,
          headers,
        });
      }),
  };
  return Layer.succeed(ObjectStorage, service);
}

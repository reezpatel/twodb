import { Effect } from "effect";
import { HostError } from "@twodb/plugin-protocol";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type CompletedPart,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { Readable } from "node:stream";
import type { ConsoleConfig } from "../config.js";
import type { ConsoleDatabase } from "../db/schema.js";
import {
  parseRecordingScope,
  recordingKey,
  recordingPrefix,
  recordingScopeAccessKey,
  recordingScopeId,
  recordingScopeSecret,
  type RecordingScope,
} from "./recording-scope.js";

export interface RecordingStorageScope {
  scopeId: string;
  endpoint: string;
  bucket: "attendee";
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: true;
}

export interface RecordingObject {
  size: number;
  contentType: string;
  etag: string | null;
  lastModified: string | null;
  contentRange?: string;
  acceptRanges?: string;
}

const fail = (code: string, message: string, retryable = false) => new HostError({ code, message, retryable });
const registrationKey = (scopeId: string) => `recording.scope.${scopeId}`;
const typeOf = (value: string | undefined) => {
  const result = value?.trim() || "application/octet-stream";
  if (result.length > 255 || !result.includes("/") || /[\u0000-\u001f\u007f]/.test(result))
    throw fail("invalid_content_type", "Invalid recording content type");
  return result;
};

function errorOf(operation: string, error: unknown): HostError {
  if (error instanceof HostError) return error;
  const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
  const name = (error as { name?: string })?.name;
  if (status === 404 || name === "NoSuchKey" || name === "NotFound") return fail("storage_not_found", `${operation}: recording not found`);
  return fail("storage_failed", `${operation} failed: ${error instanceof Error ? error.message : String(error)}`, true);
}

function metadata(key: string, value: Record<string, any>, range?: string): RecordingObject {
  return {
    size: Number(range ? value.ContentRange?.match(/\/(\d+)$/)?.[1] : (value.ContentLength ?? 0)),
    contentType: value.ContentType ?? "application/octet-stream",
    etag: value.ETag ?? null,
    lastModified: value.LastModified?.toISOString?.() ?? null,
    ...(value.ContentRange ? { contentRange: value.ContentRange } : {}),
    ...(value.AcceptRanges ? { acceptRanges: value.AcceptRanges } : {}),
  };
}

/**
 * A native, per-Attendee-instance S3 surface. The runner only receives derived scope credentials;
 * these master credentials remain inside Console and are used solely to address that instance's prefix.
 */
export class RecordingStorageService {
  private readonly client: S3Client;
  constructor(
    private readonly db: ConsoleDatabase,
    private readonly config: ConsoleConfig,
    private readonly authSecret: string,
  ) {
    this.client = new S3Client({
      endpoint: config.s3.endpoint,
      region: config.s3.region,
      forcePathStyle: config.s3.forcePathStyle,
      credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
    });
  }

  issue(
    invocation: { caller: { pluginId: string | null }; actor: { workspaceId: string } },
    instanceId: string,
  ): Effect.Effect<RecordingStorageScope, HostError> {
    return Effect.gen(this, function* () {
      if (invocation.caller.pluginId !== "toolkit") return yield* fail("permission_denied", "Only Toolkit may issue recording-storage credentials");
      const scopeId = recordingScopeId(invocation.actor.workspaceId, instanceId);
      const db = this.db;
      const config = this.config;
      const authSecret = this.authSecret;
      yield* Effect.tryPromise({
        try: () =>
          db
            .insertInto("console_config")
            .values({
              key: registrationKey(scopeId),
              value_json: JSON.stringify({ workspaceId: invocation.actor.workspaceId, instanceId }),
              updated_at: new Date().toISOString(),
            })
            .onConflict((oc) => oc.column("key").doNothing())
            .execute(),
        catch: () => fail("storage_failed", "Could not register recording storage", true),
      });
      return {
        scopeId,
        endpoint: `${this.config.consoleUrl.replace(/\/$/, "")}/apps/toolkit/recording-storage/${scopeId}`,
        bucket: "attendee",
        region: this.config.s3.region,
        accessKeyId: recordingScopeAccessKey(scopeId),
        secretAccessKey: recordingScopeSecret(this.authSecret, scopeId),
        forcePathStyle: true,
      };
    });
  }

  async authorize(scopeId: string): Promise<RecordingScope> {
    let scope: RecordingScope;
    try {
      scope = parseRecordingScope(scopeId);
    } catch {
      throw fail("permission_denied", "Invalid recording scope");
    }
    const row = await this.db.selectFrom("console_config").select("key").where("key", "=", registrationKey(scopeId)).executeTakeFirst();
    if (!row) throw fail("permission_denied", "Recording scope is not registered or has been revoked");
    return scope;
  }

  async revoke(invocation: { caller: { pluginId: string | null }; actor: { workspaceId: string } }, instanceId: string): Promise<boolean> {
    if (invocation.caller.pluginId !== "toolkit") throw fail("permission_denied", "Only Toolkit may revoke recording-storage credentials");
    const scopeId = recordingScopeId(invocation.actor.workspaceId, instanceId);
    const result = await this.db.deleteFrom("console_config").where("key", "=", registrationKey(scopeId)).executeTakeFirst();
    return Number(result.numDeletedRows) > 0;
  }

  async upload(scope: RecordingScope, key: string, body: Readable, size: number, contentType?: string): Promise<RecordingObject> {
    const limit = this.config.recordingStorage.maxObjectBytes;
    if (!Number.isSafeInteger(size) || size < 0 || size > limit) throw fail("invalid_size", `Recording size must be between 0 and ${limit} bytes`);
    const params = { Bucket: this.config.s3.bucket, Key: recordingKey(scope, key), Body: body, ContentLength: size, ContentType: typeOf(contentType) };
    try {
      if (size <= 64 * 1024 * 1024) {
        const result = await this.client.send(new PutObjectCommand(params));
        return metadata(key, { ...result, ContentLength: size, ContentType: params.ContentType });
      }
      // The default Console object service is intentionally limited to 256 MiB. Recording uploads
      // use the same streaming/multipart machinery with their explicit, separately configured limit.
      let received = 0;
      body.on("data", (chunk: Buffer | Uint8Array) => {
        received += chunk.byteLength;
        if (received > size) body.destroy(fail("size_mismatch", "Recording exceeds its declared size"));
      });
      const upload = new Upload({ client: this.client, params, partSize: 8 * 1024 * 1024, queueSize: 2, leavePartsOnError: false });
      const result = await upload.done();
      if (received !== size) {
        await this.client.send(new DeleteObjectCommand({ Bucket: params.Bucket, Key: params.Key })).catch(() => undefined);
        throw fail("size_mismatch", "Recording body does not match its declared size");
      }
      return metadata(key, { ...result, ContentLength: size, ContentType: params.ContentType });
    } catch (error) {
      throw errorOf("upload", error);
    }
  }

  async createMultipart(scope: RecordingScope, key: string, contentType?: string) {
    try {
      const result = await this.client.send(
        new CreateMultipartUploadCommand({ Bucket: this.config.s3.bucket, Key: recordingKey(scope, key), ContentType: typeOf(contentType) }),
      );
      if (!result.UploadId) throw new Error("storage returned no upload id");
      return result.UploadId;
    } catch (error) {
      throw errorOf("create multipart upload", error);
    }
  }

  async uploadPart(scope: RecordingScope, key: string, uploadId: string, partNumber: number, body: Readable, size: number) {
    if (!Number.isSafeInteger(size) || size < 0 || size > this.config.recordingStorage.maxObjectBytes)
      throw fail("invalid_size", "Invalid recording part size");
    try {
      const result = await this.client.send(
        new UploadPartCommand({
          Bucket: this.config.s3.bucket,
          Key: recordingKey(scope, key),
          UploadId: uploadId,
          PartNumber: partNumber,
          ContentLength: size,
          Body: body,
        }),
      );
      if (!result.ETag) throw new Error("storage returned no part etag");
      return result.ETag;
    } catch (error) {
      throw errorOf("upload recording part", error);
    }
  }

  async completeMultipart(scope: RecordingScope, key: string, uploadId: string, parts: CompletedPart[]) {
    try {
      const result = await this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.config.s3.bucket,
          Key: recordingKey(scope, key),
          UploadId: uploadId,
          MultipartUpload: { Parts: parts },
        }),
      );
      return { etag: result.ETag ?? null, location: result.Location ?? null };
    } catch (error) {
      throw errorOf("complete multipart upload", error);
    }
  }

  async abortMultipart(scope: RecordingScope, key: string, uploadId: string) {
    try {
      await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.config.s3.bucket, Key: recordingKey(scope, key), UploadId: uploadId }));
    } catch (error) {
      throw errorOf("abort multipart upload", error);
    }
  }

  async head(scope: RecordingScope, key: string): Promise<RecordingObject> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.config.s3.bucket, Key: recordingKey(scope, key) }));
      return metadata(key, result);
    } catch (error) {
      throw errorOf("head recording", error);
    }
  }

  async download(scope: RecordingScope, key: string, range?: string): Promise<{ metadata: RecordingObject; body: Readable; status: number }> {
    if (range && !/^bytes=\d*-\d*$/.test(range)) throw fail("invalid_range", "Only one byte range is supported");
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.config.s3.bucket, Key: recordingKey(scope, key), Range: range }));
      if (!result.Body) throw new Error("storage returned no body");
      return { metadata: metadata(key, result, range), body: result.Body as Readable, status: result.ContentRange ? 206 : 200 };
    } catch (error) {
      throw errorOf("download recording", error);
    }
  }

  async delete(scope: RecordingScope, key: string) {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.config.s3.bucket, Key: recordingKey(scope, key) }));
    } catch (error) {
      throw errorOf("delete recording", error);
    }
  }

  async list(scope: RecordingScope, prefix: string, cursor?: string) {
    try {
      const fullPrefix = `${recordingPrefix(scope)}${prefix}`;
      const result = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.config.s3.bucket, Prefix: fullPrefix, ContinuationToken: cursor, MaxKeys: 1000 }),
      );
      const base = recordingPrefix(scope);
      return {
        objects: (result.Contents ?? []).map((item) => ({ ...metadata(item.Key!.slice(base.length), item), key: item.Key!.slice(base.length) })),
        truncated: Boolean(result.IsTruncated),
        nextCursor: result.NextContinuationToken ?? null,
      };
    } catch (error) {
      throw errorOf("list recordings", error);
    }
  }
}

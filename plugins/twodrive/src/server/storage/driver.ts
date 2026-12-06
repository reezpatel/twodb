import { createReadStream, promises as fs } from "node:fs";
import { Readable } from "node:stream";
import * as path from "node:path";
import { Effect, type Scope } from "effect";
import type { HostError } from "@twodb/plugin-protocol";
import { DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { fail } from "../errors.js";

// Storage drivers — every backend (S3-compatible bucket or local path) implements this. Paths are
// backend-root-relative, "/"-separated, no leading slash. Virtual-storage prefixes are applied by the store,
// NOT by the driver. Every failure is a typed HostError (`storage_failed`, retryable) so backend details
// never leak raw to the gateway.

export interface RawObject {
  path: string;
  size: number;
  etag?: string;
}

export type DriverError = HostError;

export interface StorageDriver {
  /** Lists all objects under a prefix, recursively (used by hard deletes). */
  list(prefix: string): Effect.Effect<RawObject[], DriverError>;
  get(path: string): Effect.Effect<{ body: Buffer; contentType?: string }, DriverError>;
  /** Opens an object for streaming; the stream is destroyed when the returned scope closes. */
  stream(path: string): Effect.Effect<Readable, DriverError, Scope.Scope>;
  put(path: string, data: Buffer | Uint8Array, contentType?: string): Effect.Effect<void, DriverError>;
  del(path: string): Effect.Effect<void, DriverError>;
  /** Recursively deletes everything under a prefix; returns the number of deleted objects. */
  delPrefix(prefix: string): Effect.Effect<number, DriverError>;
  /** Block drivers create real directories. */
  mkdir?: (path: string) => Effect.Effect<void, DriverError>;
  /** Fails with `backend_unreachable` when the backend can't be used. */
  test(): Effect.Effect<void, DriverError>;
}

/** Normalizes a relative path into safe segments; fails on traversal. */
export const pathSegments = (rel: string): Effect.Effect<string[], HostError> => {
  const segments = rel.split("/").filter((s) => s.length > 0);
  if (segments.some((s) => s === "." || s === ".." || s.includes("\\"))) return fail("invalid_path", "invalid path");
  return Effect.succeed(segments);
};

export const normalizePath = (rel: string): Effect.Effect<string, HostError> => Effect.map(pathSegments(rel), (segments) => segments.join("/"));

export const joinPath = (...parts: (string | undefined)[]): string => parts.filter((p) => p && p.length > 0).join("/");

const storageError = (operation: string) => (cause: unknown) =>
  fail("storage_failed", `storage ${operation} failed${cause instanceof Error && cause.name ? ` (${cause.name})` : ""}`, true);

const io = <A>(operation: string, f: () => Promise<A>): Effect.Effect<A, HostError> => Effect.tryPromise({ try: f, catch: storageError(operation) });

// --- S3 / object ---------------------------------------------------------------------------------------------

export interface S3DriverConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

/**
 * Builds an S3 driver. The client lives for as long as the driver is cached (see storage/registry.ts); call
 * `destroy` on eviction — it is not tied to a request scope.
 */
export const createS3Driver = (config: S3DriverConfig): { driver: StorageDriver; destroy: () => void } => {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const bucket = config.bucket;
  const list: StorageDriver["list"] = (prefix) =>
    io("list", async () => {
      const out: RawObject[] = [];
      let token: string | undefined;
      do {
        const res = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
        for (const obj of res.Contents ?? []) {
          if (!obj.Key) continue;
          out.push({ path: obj.Key, size: Number(obj.Size ?? 0), etag: obj.ETag?.replace(/"/g, "") });
        }
        token = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (token);
      return out;
    });
  const deleteKeys = (keys: string[]) =>
    io("delete", async () => {
      // DeleteObjects accepts up to 1000 keys per request.
      for (let i = 0; i < keys.length; i += 1000) {
        await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })) } }));
      }
    });

  const driver: StorageDriver = {
    list,
    get: (key) =>
      io("read", async () => {
        const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const bytes = await res.Body?.transformToByteArray();
        if (!bytes) throw new Error("empty object");
        return { body: Buffer.from(bytes), contentType: res.ContentType };
      }),
    stream: (key) =>
      Effect.map(
        Effect.acquireRelease(
          io("read", async () => {
            const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
            const body = res.Body as unknown;
            // Newer @aws-sdk/client-s3 returns a Node Readable (ChecksumStream); older builds a web ReadableStream.
            if (body instanceof Readable) return body as Readable;
            if (body) return Readable.fromWeb(body as never);
            throw new Error("empty object");
          }),
          (stream) => Effect.sync(() => stream.destroy()),
        ),
        (stream) => stream,
      ),
    put: (key, data, contentType) =>
      io("write", () => client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ...(contentType ? { ContentType: contentType } : {}) }))).pipe(
        Effect.asVoid,
      ),
    del: (key) => deleteKeys([key]),
    delPrefix: (prefix) =>
      Effect.flatMap(list(prefix), (objects) => (objects.length === 0 ? Effect.succeed(0) : Effect.as(deleteKeys(objects.map((o) => o.path)), objects.length))),
    test: () =>
      Effect.tryPromise({
        try: () => client.send(new HeadBucketCommand({ Bucket: bucket })),
        catch: () => fail("backend_unreachable", "backend unreachable"),
      }),
  };
  return { driver, destroy: () => client.destroy() };
};

// --- local filesystem ----------------------------------------------------------------------------------------

export interface LocalDriverConfig {
  rootPath: string;
}

export function createLocalDriver(config: LocalDriverConfig): StorageDriver {
  const root = path.resolve(config.rootPath);
  const abs = (rel: string) =>
    Effect.flatMap(pathSegments(rel), (segments) => {
      const target = path.resolve(root, ...segments);
      if (target !== root && !target.startsWith(root + path.sep)) return fail("invalid_path", "path escapes storage root");
      return Effect.succeed(target);
    });

  return {
    list: (prefix) =>
      Effect.flatMap(abs(prefix), (start) =>
        io("list", async () => {
          const out: RawObject[] = [];
          const walk = async (dir: string, rel: string) => {
            const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
            for (const entry of entries) {
              const childRel = rel ? `${rel}/${entry.name}` : entry.name;
              if (entry.isDirectory()) await walk(path.join(dir, entry.name), childRel);
              else if (entry.isFile()) out.push({ path: childRel, size: (await fs.stat(path.join(dir, entry.name))).size });
            }
          };
          await walk(start, prefix.split("/").filter(Boolean).join("/"));
          return out;
        }),
      ),
    get: (rel) => Effect.flatMap(abs(rel), (target) => io("read", async () => ({ body: await fs.readFile(target) }))),
    stream: (rel) =>
      Effect.flatMap(abs(rel), (target) =>
        io("read", async () => {
          const size = (await fs.stat(target)).size;
          return createReadStream(target, { start: 0, end: Math.max(size - 1, 0) });
        }),
      ),
    put: (rel, data) =>
      Effect.flatMap(abs(rel), (target) =>
        io("write", async () => {
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.writeFile(target, data);
        }),
      ),
    del: (rel) => Effect.flatMap(abs(rel), (target) => io("delete", () => fs.rm(target, { force: true }))),
    delPrefix: (prefix) =>
      Effect.flatMap(abs(prefix), (target) =>
        io("delete", async () => {
          let count = 0;
          const countFiles = async (dir: string) => {
            const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
            for (const entry of entries) {
              if (entry.isDirectory()) await countFiles(path.join(dir, entry.name));
              else count += 1;
            }
          };
          await countFiles(target);
          await fs.rm(target, { recursive: true, force: true });
          return count;
        }),
      ),
    mkdir: (rel) => Effect.flatMap(abs(rel), (target) => io("write", () => fs.mkdir(target, { recursive: true }))),
    test: () =>
      io("test", async () => {
        const stat = await fs.stat(root);
        if (!stat.isDirectory()) throw new Error("not a directory");
      }).pipe(Effect.mapError(() => fail("backend_unreachable", "root path is not a directory"))),
  };
}

// --- mime / preview -------------------------------------------------------------------------------------------

export type PreviewType = "image" | "video" | "audio" | "pdf" | "text" | "archive" | "other";

const TEXT_EXT = new Set([
  ".txt",
  ".md",
  ".json",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".css",
  ".html",
  ".htm",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".sh",
  ".yml",
  ".yaml",
  ".toml",
  ".sql",
  ".csv",
  ".xml",
  ".svg",
  ".log",
]);
const ARCHIVE_EXT = new Set([".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar"]);
const MIME: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  csv: "text/csv",
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

export const previewTypeFor = (mimeType: string | null, path: string): PreviewType => {
  if (mimeType?.startsWith("image/")) return "image";
  if (mimeType?.startsWith("video/")) return "video";
  if (mimeType?.startsWith("audio/")) return "audio";
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType?.startsWith("text/") || mimeType === "application/json") return "text";
  const dot = path.lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : "";
  if (TEXT_EXT.has(ext)) return "text";
  if (ARCHIVE_EXT.has(ext)) return "archive";
  return "other";
};

export const guessMime = (p: string): string => MIME[p.slice(p.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";

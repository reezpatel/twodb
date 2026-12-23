import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";
import { HostError } from "@twodb/plugin-protocol";
import type { ConsoleConfig } from "../config.js";
import { normalizeObjectKey } from "./keys.js";

export type StorageRoot = "workspace" | "bucket";

export interface StorageEntry {
  /** Key relative to the browsed root (what the client sends back). */
  key: string;
  name: string;
  size: number;
  lastModified: string | null;
}

export interface StorageListing {
  root: StorageRoot;
  /** Prefix relative to the root, always "" or "a/b/" — never a bare key. */
  prefix: string;
  /** Common prefixes directly under `prefix` (folder names, with trailing slash). */
  folders: string[];
  objects: StorageEntry[];
  truncated: boolean;
  nextCursor: string | null;
}

export class StorageBrowserError extends Error {
  constructor(
    readonly code: "invalid_prefix" | "forbidden" | "not_found" | "too_large" | "storage_failed",
    message: string,
  ) {
    super(message);
  }
}

const PAGE_SIZE = 500;
const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;

export interface StorageBrowser {
  /** The root a given caller may browse. Superadmins may opt into the whole bucket. */
  resolveRoot(input: { superadmin: boolean; root?: string }): StorageRoot;
  list(root: StorageRoot, workspaceId: string, prefix: string, cursor?: string | null): Promise<StorageListing>;
  get(root: StorageRoot, workspaceId: string, key: string): Promise<{ metadata: StorageEntry; contentType: string; body: Readable }>;
  put(root: StorageRoot, workspaceId: string, key: string, body: Buffer, contentType: string): Promise<StorageEntry>;
  delete(root: StorageRoot, workspaceId: string, key: string): Promise<void>;
}

/**
 * Admin bucket browser for the console UI. Unlike `ObjectStorage` (plugin-facing, capability-gated,
 * per-invocation), this one is gated by the console's own session + role checks and scopes every key
 * under an authorized root so a member can never reach another workspace's prefix.
 */
export function createStorageBrowser(config: ConsoleConfig): StorageBrowser {
  const client = new S3Client({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    forcePathStyle: config.s3.forcePathStyle,
    credentials: { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey },
  });
  const bucket = config.s3.bucket;

  const rootPrefix = (root: StorageRoot, workspaceId: string) => (root === "bucket" ? "" : `workspace/${workspaceId}/`);

  /** Normalizes a relative path the client sent, or raises invalid_prefix (dot segments, NUL, absolute paths, too long). */
  const relative = (value: string, what: "Prefix" | "Object key"): string => {
    try {
      return normalizeObjectKey(value);
    } catch (error) {
      if (error instanceof HostError || (error as any)?._tag === "HostError") throw new StorageBrowserError("invalid_prefix", `${what} must be a safe relative path`);
      throw error;
    }
  };

  /** Normalizes a client prefix and asserts it stays under the root. Returns the S3 prefix to list. */
  const scopedPrefix = (root: StorageRoot, workspaceId: string, prefix: string): string => {
    const base = rootPrefix(root, workspaceId);
    const clean = prefix.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
    if (!clean) return base;
    const full = `${base}${relative(clean, "Prefix")}/`;
    if (full.length > 1024) throw new StorageBrowserError("invalid_prefix", "Prefix is too long");
    return full;
  };

  /** A relative object key under the root → the full S3 key, verified to be inside the root. */
  const scopedKey = (root: StorageRoot, workspaceId: string, key: string): string => {
    const base = rootPrefix(root, workspaceId);
    const full = `${base}${relative(key, "Object key")}`;
    // Defense in depth: normalizeObjectKey already rejects dot segments; assert containment anyway.
    if (!full.startsWith(base) || full.slice(base.length).split("/").some((part) => !part || part === "." || part === ".."))
      throw new StorageBrowserError("forbidden", "Object is outside the browsed root");
    return full;
  };

  /** S3 signals a missing object as NoSuchKey; a 404 on list is a missing bucket (a configuration problem, not "not found"). */
  const wrap = async <T>(operation: "list" | "get" | "put" | "head" | "delete", run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof StorageBrowserError) throw error;
      const status = (error as any)?.$metadata?.httpStatusCode;
      const name = (error as any)?.name;
      const missingObject = name === "NoSuchKey" || (status === 404 && name !== "NoSuchBucket");
      if (missingObject && operation !== "list") throw new StorageBrowserError("not_found", `${operation}: object not found`);
      const message = error instanceof Error ? error.message : String(error);
      const detail = name === "NoSuchBucket" ? `bucket "${bucket}" does not exist` : message.slice(0, 200);
      throw new StorageBrowserError("storage_failed", `${operation} failed: ${detail}`);
    }
  };

  const toEntry = (base: string, key: string, value: any): StorageEntry => ({
    key: key.slice(base.length),
    name: key.slice(key.lastIndexOf("/") + 1),
    size: Number(value.Size ?? value.ContentLength ?? 0),
    lastModified: value.LastModified?.toISOString?.() ?? null,
  });

  return {
    resolveRoot({ superadmin, root }) {
      if (root === "bucket") {
        if (!superadmin) throw new StorageBrowserError("forbidden", "Only superadmins can browse the whole bucket");
        return "bucket";
      }
      return "workspace";
    },

    async list(root, workspaceId, prefix, cursor = null) {
      const full = scopedPrefix(root, workspaceId, prefix);
      const base = rootPrefix(root, workspaceId);
      const result = await wrap("list", () =>
        client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: full,
            Delimiter: "/",
            MaxKeys: PAGE_SIZE,
            ContinuationToken: cursor ?? undefined,
          }),
        ),
      );
      return {
        root,
        prefix: full.slice(base.length),
        folders: (result.CommonPrefixes ?? []).map((entry) => entry.Prefix!.slice(full.length)).filter((name) => name.endsWith("/")).map((name) => name.slice(0, -1)),
        objects: (result.Contents ?? [])
          .filter((entry) => entry.Key && entry.Key !== full)
          .map((entry) => toEntry(base, entry.Key!, entry)),
        truncated: Boolean(result.IsTruncated),
        nextCursor: result.IsTruncated ? (result.NextContinuationToken ?? null) : null,
      };
    },

    async get(root, workspaceId, key) {
      const full = scopedKey(root, workspaceId, key);
      const base = rootPrefix(root, workspaceId);
      const result = await wrap("get", () => client.send(new GetObjectCommand({ Bucket: bucket, Key: full })));
      if (!result.Body) throw new StorageBrowserError("not_found", "Object has no body");
      const metadata = toEntry(base, full, { ...result, Key: full, LastModified: result.LastModified });
      return { metadata, contentType: result.ContentType ?? "application/octet-stream", body: result.Body as Readable };
    },

    async put(root, workspaceId, key, body, contentType) {
      if (body.byteLength > MAX_UPLOAD_BYTES) throw new StorageBrowserError("too_large", "Uploads are limited to 64 MiB");
      const full = scopedKey(root, workspaceId, key);
      const base = rootPrefix(root, workspaceId);
      const type = contentType.trim() || "application/octet-stream";
      await wrap("put", () => client.send(new PutObjectCommand({ Bucket: bucket, Key: full, Body: body, ContentLength: body.byteLength, ContentType: type })));
      const head = await wrap("head", () => client.send(new HeadObjectCommand({ Bucket: bucket, Key: full })));
      return toEntry(base, full, { ...head, Key: full, LastModified: head.LastModified });
    },

    async delete(root, workspaceId, key) {
      const full = scopedKey(root, workspaceId, key);
      await wrap("delete", () => client.send(new DeleteObjectCommand({ Bucket: bucket, Key: full })));
    },
  };
}


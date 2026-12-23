import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { Effect } from "effect";
import { CreateBucketCommand, DeleteObjectCommand, HeadObjectCommand, ListMultipartUploadsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { PluginManifest } from "@twodb/plugin-protocol";
import { objectStorageLayer, ObjectStorage, type ObjectStorageService } from "../src/storage/object-storage.js";
import { InvocationSigner, requestContext } from "../src/security/invocation.js";
import type { ConsoleConfig } from "../src/config.js";

const enabled = process.env.TWODB_STORAGE_INTEGRATION === "true";
const endpoint = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const region = process.env.S3_REGION ?? "us-east-1";
const credentials = { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "twodb", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret" };
const bucket = process.env.S3_TEST_BUCKET ?? `twodb-stream-test-${process.pid}`;
const config = { s3: { endpoint, region, bucket, forcePathStyle: true, ...credentials } } as ConsoleConfig;
const client = new S3Client({ endpoint, region, forcePathStyle: true, credentials });
const manifest = new PluginManifest({
  manifestVersion: 1,
  id: "demo",
  name: "Demo",
  version: "1.0.0",
  trust: "internal",
  protocol: { major: 1, entry: "./dist/server.js" },
  resources: { database: false, databaseSchemaVersion: 1, rollbackCompatibleWith: 1, objectStorage: true, filesystem: "none" },
  permissions: { mode: "allow-all-internal", requests: [], publishes: [], subscribes: [] },
  delegations: [],
});
const signer = new InvocationSigner({} as any, "storage-test");
const invocation = signer.issue(requestContext({ workspaceId: "workspace-stream", kind: "system", callerPluginId: "demo" }));
const keys = new Set<string>();
const fullKey = (key: string) => `workspace/${invocation.actor.workspaceId}/plugin/demo/${key}`;
const fromBuffer = (buffer: Buffer) =>
  Readable.from(
    (async function* () {
      for (let offset = 0; offset < buffer.length; offset += 97 * 1024) yield buffer.subarray(offset, offset + 97 * 1024);
    })(),
  );

describe("S3 object storage streaming", { skip: !enabled }, () => {
  let storage: ObjectStorageService;

  before(async () => {
    await client.send(new CreateBucketCommand({ Bucket: bucket })).catch((error) => {
      if (error?.name !== "BucketAlreadyOwnedByYou") throw error;
    });
    storage = Effect.runSync(
      Effect.provide(ObjectStorage, objectStorageLayer(config, { maxObjectBytes: 32 * 1024 * 1024, partSize: 5 * 1024 * 1024, queueSize: 2, concurrency: 2 })),
    );
  });

  after(async () => {
    for (const key of keys) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: fullKey(key) })).catch(() => undefined);
  });

  it("uses multipart for a source larger than one part and streams it back", { timeout: 60_000 }, async () => {
    const size = 12 * 1024 * 1024 + 17;
    const bytes = Buffer.alloc(size);
    for (let index = 0; index < bytes.length; index += 4096) bytes[index] = (index / 4096) % 251;
    const result = await Effect.runPromise(storage.putStream(invocation, manifest, "large/object.bin", fromBuffer(bytes), bytes.length, "application/test"));
    keys.add(result.key);
    assert.equal(result.size, bytes.length);
    assert.equal(result.contentType, "application/test");
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: fullKey(result.key) }));
    assert.equal(Number(head.ContentLength), bytes.length);
    assert.equal(head.ContentType, "application/test");
    const downloaded = await Effect.runPromise(storage.getStream(invocation, manifest, result.key));
    assert.equal(downloaded.metadata.size, bytes.length);
    const chunks: Buffer[] = [];
    for await (const chunk of downloaded.body) chunks.push(Buffer.from(chunk));
    assert.deepEqual(Buffer.concat(chunks), bytes);
  });

  it("enforces exact size, maximum size, content type, and empty objects", async () => {
    const short = await Effect.runPromiseExit(storage.putStream(invocation, manifest, "short.bin", fromBuffer(Buffer.from("a")), 2, "text/plain"));
    assert.equal(short._tag, "Failure");
    assert.match(JSON.stringify(short), /size_mismatch/);
    await assert.rejects(client.send(new HeadObjectCommand({ Bucket: bucket, Key: fullKey("short.bin") })));
    const large = await Effect.runPromiseExit(storage.putStream(invocation, manifest, "large.bin", fromBuffer(Buffer.from("abc")), 2, "text/plain"));
    assert.match(JSON.stringify(large), /size_mismatch/);
    const tooLarge = await Effect.runPromiseExit(
      storage.putStream(invocation, manifest, "too-large.bin", fromBuffer(Buffer.alloc(0)), 33 * 1024 * 1024, "text/plain"),
    );
    assert.match(JSON.stringify(tooLarge), /invalid_size/);
    const badType = await Effect.runPromiseExit(storage.putStream(invocation, manifest, "bad-type.bin", fromBuffer(Buffer.alloc(0)), 0, "not-a-type"));
    assert.match(JSON.stringify(badType), /invalid_content_type/);
    const empty = await Effect.runPromise(storage.putStream(invocation, manifest, "empty.bin", fromBuffer(Buffer.alloc(0)), 0, "text/plain"));
    keys.add(empty.key);
    assert.equal(empty.size, 0);
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: fullKey("empty.bin") }));
    assert.equal(Number(head.ContentLength), 0);
  });

  it("honors S3 continuation tokens and keeps objects scoped", async () => {
    for (const key of ["page/a", "page/b", "page/c"]) {
      await Effect.runPromise(storage.put(invocation, manifest, key, Buffer.from(key), "text/plain"));
      keys.add(key);
    }
    const first = await Effect.runPromise(storage.list(invocation, manifest, "page/", 2));
    assert.equal(first.objects.length, 2);
    assert.ok(first.nextCursor);
    const second = await Effect.runPromise(storage.list(invocation, manifest, "page/", 2, first.nextCursor));
    assert.equal(second.objects.length, 1);
    assert.equal(second.nextCursor, null);
    assert.deepEqual([...first.objects, ...second.objects].map((item) => item.key).sort(), ["page/a", "page/b", "page/c"]);
    const foreign = signer.issue(requestContext({ workspaceId: "workspace-other", kind: "system", callerPluginId: "demo" }));
    assert.equal((await Effect.runPromise(storage.list(foreign, manifest, "page/", 10))).objects.length, 0);
  });

  it("aborts multipart work when interrupted", async () => {
    const source = Readable.from(
      (async function* () {
        for (let index = 0; index < 256; index++) {
          await new Promise((resolve) => setTimeout(resolve, 2));
          yield new Uint8Array(64 * 1024);
        }
      })(),
    );
    const controller = new AbortController();
    const pending = Effect.runPromise(storage.putStream(invocation, manifest, "aborted.bin", source, 16 * 1024 * 1024, "application/octet-stream"), {
      signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    controller.abort();
    await assert.rejects(pending);
    await assert.rejects(client.send(new HeadObjectCommand({ Bucket: bucket, Key: fullKey("aborted.bin") })));
    const remaining = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: fullKey("aborted.bin") }));
    assert.equal(remaining.KeyCount ?? 0, 0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const multipart = await client.send(new ListMultipartUploadsCommand({ Bucket: bucket, Prefix: fullKey("aborted.bin") }));
    assert.equal(multipart.Uploads?.length ?? 0, 0);
  });
});

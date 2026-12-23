import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { DEFAULT_STORAGE_MAX_OBJECT_BYTES, PluginManifest } from "@twodb/plugin-protocol";
import { ObjectStorage, objectStorageLayer } from "../src/storage/object-storage.js";
import { InvocationSigner, requestContext } from "../src/security/invocation.js";
import type { ConsoleConfig } from "../src/config.js";

// Live round-trip (opt-in): TWODB_STORAGE_INTEGRATION=true S3_ENDPOINT=<internal> S3_PUBLIC_ENDPOINT=<public>
// S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… tsx --test test/storage-presign.test.ts
// Without S3_PUBLIC_ENDPOINT the public endpoint IS S3_ENDPOINT (clients reach storage where the console does).
const enabled = process.env.TWODB_STORAGE_INTEGRATION === "true";
const endpoint = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const publicEndpoint = process.env.S3_PUBLIC_ENDPOINT ?? "";
const region = process.env.S3_REGION ?? "us-east-1";
const credentials = { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "twodb", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret" };
const bucket = process.env.S3_TEST_BUCKET ?? `twodb-presign-test-${process.pid}`;

// Unset S3_PUBLIC_ENDPOINT → presign against S3_ENDPOINT itself.
const internalOnly = { s3: { endpoint, region, bucket, forcePathStyle: true, publicEndpoint: endpoint, ...credentials } } as unknown as ConsoleConfig;
const withPublic = {
  s3: { endpoint, region, bucket, forcePathStyle: true, publicEndpoint: `${publicEndpoint.replace(/\/+$/, "")}/`, ...credentials },
} as unknown as ConsoleConfig;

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
const invocation = signer.issue(requestContext({ workspaceId: "workspace-presign", kind: "system", callerPluginId: "demo" }));
const scopedKey = (key: string) => `workspace/${invocation.actor.workspaceId}/plugin/demo/${key}`;

const presign = (config: ConsoleConfig, operation: "put" | "get", key: string, expiresInSeconds = 900, contentType = "image/png") =>
  Effect.runPromise(
    Effect.provide(
      ObjectStorage.pipe(Effect.flatMap((s) => s.presign(invocation, manifest, operation, key, expiresInSeconds, contentType))),
      objectStorageLayer(config),
    ),
  );

const hostOf = (url: string) => new URL(url).host;
const pathOf = (url: string) => new URL(url).pathname;
const expiryOf = (url: string) => Number(new URL(url).searchParams.get("X-Amz-Expires"));

describe("presigned URL host selection", () => {
  it("signs against S3_ENDPOINT when S3_PUBLIC_ENDPOINT is unset (clients reach storage where the console does)", async () => {
    const op = await presign(internalOnly, "get", "media/pin-1");
    assert.equal(hostOf(op.url), hostOf(endpoint));
    assert.ok(pathOf(op.url).endsWith(`/${bucket}/${scopedKey("media/pin-1")}`));
    assert.equal(op.method, "GET");
  });

  it("exposes the object size limit the host RPC enforces for presigned PUTs (a 20 GiB backstop, not a user cap)", () => {
    const service = Effect.runSync(Effect.provide(ObjectStorage, objectStorageLayer(withPublic)));
    assert.equal(service.maxObjectBytes, DEFAULT_STORAGE_MAX_OBJECT_BYTES);
    assert.equal(service.maxObjectBytes, 20 * 1024 * 1024 * 1024);
    const capped = Effect.runSync(Effect.provide(ObjectStorage, objectStorageLayer(withPublic, { maxObjectBytes: 1024 })));
    assert.equal(capped.maxObjectBytes, 1024, "callers may still pass a tighter limit");
  });
});

// Host selection needs a real public endpoint to assert against; pass S3_PUBLIC_ENDPOINT to run these.
describe("presigned URL host selection (public endpoint)", { skip: !publicEndpoint }, () => {
  it("signs against S3_PUBLIC_ENDPOINT when configured, path-style, trailing slash normalised", async () => {
    const op = await presign(withPublic, "get", "media/pin-1");
    assert.equal(hostOf(op.url), hostOf(publicEndpoint));
    assert.equal(new URL(op.url).protocol, "https:");
    assert.ok(pathOf(op.url).startsWith(`/${bucket}/`), "path-style: bucket is the first path segment");
    assert.ok(pathOf(op.url).endsWith(`/${scopedKey("media/pin-1")}`));
    assert.deepEqual(Object.keys(op.headers), []);
  });

  it("a presigned PUT carries the content type the client must send, and the signed host is the public one", async () => {
    const op = await presign(withPublic, "put", "media/pin-2", 3600, "video/mp4");
    assert.equal(op.method, "PUT");
    assert.equal(hostOf(op.url), hostOf(publicEndpoint));
    assert.deepEqual(op.headers, { "content-type": "video/mp4" });
  });

  it("clamps expiry to [15, 3600] seconds", async () => {
    assert.equal(expiryOf((await presign(withPublic, "put", "k", 1)).url), 15);
    assert.equal(expiryOf((await presign(withPublic, "put", "k", 3600)).url), 3600);
    assert.equal(expiryOf((await presign(withPublic, "put", "k", 7 * 24 * 3600)).url), 3600);
  });
});

describe("presigned PUT/GET round-trip through the public endpoint", { skip: !enabled || !publicEndpoint }, () => {
  const client = new S3Client({ endpoint, region, forcePathStyle: true, credentials });
  before(async () => {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  });
  after(async () => {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: scopedKey("media/roundtrip") })).catch(() => undefined);
    await client.send(new DeleteBucketCommand({ Bucket: bucket })).catch(() => undefined);
    client.destroy();
  });

  it("a URL signed for the public host uploads and downloads; the same key signed for the internal host is rejected via the public host", async () => {
    const put = await presign(withPublic, "put", "media/roundtrip", 600, "text/plain");
    const body = `presign ${Date.now()}`;
    const putRes = await fetch(put.url, { method: "PUT", headers: put.headers, body });
    assert.equal(putRes.status, 200, await putRes.text().catch(() => ""));

    const get = await presign(withPublic, "get", "media/roundtrip", 600);
    const getRes = await fetch(get.url);
    assert.equal(getRes.status, 200);
    assert.equal(await getRes.text(), body);

    // The premise of this whole change: SigV4 covers `host`, so an internally signed URL is unusable publicly.
    const internal = await presign(internalOnly, "get", "media/roundtrip", 600);
    const rewritten = internal.url.replace(endpoint, publicEndpoint.replace(/\/+$/, ""));
    assert.equal((await fetch(rewritten)).status, 403);

    // What landed via the public host is exactly what was PUT, visible to the internal client.
    const stored = await client.send(new GetObjectCommand({ Bucket: bucket, Key: scopedKey("media/roundtrip") }));
    assert.equal(await stored.Body!.transformToString(), body);
  });
});


import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Cause, Effect, Exit, Stream, Option } from "effect";
import { CreateBucketCommand, DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { HostError, PluginManifest } from "@twodb/plugin-protocol";
import { createSocketStorageStreamClient } from "@twodb/plugin-sdk/server";
import { RuntimeRegistry } from "../src/runtime/registry.js";
import { ObjectStorage, objectStorageLayer, type ObjectStorageService } from "../src/storage/object-storage.js";
import { InvocationSigner, requestContext } from "../src/security/invocation.js";
import type { ConsoleConfig } from "../src/config.js";

const enabled = process.env.TWODB_STORAGE_INTEGRATION === "true";
const endpoint = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const region = process.env.S3_REGION ?? "us-east-1";
const credentials = { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "twodb", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret" };
const bucket = process.env.S3_TEST_BUCKET ?? `twodb-bridge-stream-test-${process.pid}`;
const clientS3 = new S3Client({ endpoint, region, forcePathStyle: true, credentials });
const token = "bridge-stream-token";
const socketDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-bridge-stream-"));
const socketPath = path.join(socketDirectory, "host.sock");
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
let allowedManifest = true;

const db = {
  selectFrom(table: string) {
    const builder = {
      select() {
        return builder;
      },
      where() {
        return builder;
      },
      async executeTakeFirst() {
        if (table === "installed_plugin") return allowedManifest ? { manifest_json: JSON.stringify(manifest), trust: "internal" } : undefined;
        if (table === "workspace_member") return { role: "owner" };
        if (table === "space") return undefined;
        return undefined;
      },
      async execute() {
        return [];
      },
    };
    return builder;
  },
} as any;

const signer = new InvocationSigner(db, "bridge-stream-secret");
const storage: ObjectStorageService = Effect.runSync(
  Effect.provide(ObjectStorage, objectStorageLayer({ s3: { endpoint, region, bucket, forcePathStyle: true, ...credentials } } as ConsoleConfig)),
);
const registry = new RuntimeRegistry(30_000, db, storage, signer, path.join(socketDirectory, "secrets"));
const invocation = signer.issue(requestContext({ userId: "user-1", workspaceId: "workspace-bridge", callerPluginId: "demo" }));
const streamClient = createSocketStorageStreamClient({ socketPath, token });
const fullKey = (key: string) => `workspace/workspace-bridge/plugin/demo/${key}`;
const created = new Set<string>();

describe("RuntimeRegistry authenticated storage streams", { skip: !enabled }, () => {
  before(async () => {
    await clientS3.send(new CreateBucketCommand({ Bucket: bucket })).catch((error) => {
      if (error?.name !== "BucketAlreadyOwnedByYou") throw error;
    });
    await registry.startBridge("demo", manifest, token, socketPath, 1);
  });

  after(async () => {
    streamClient.close();
    await registry.stopBridge("demo");
    for (const key of created) await clientS3.send(new DeleteObjectCommand({ Bucket: bucket, Key: fullKey(key) })).catch(() => undefined);
    await fs.rm(socketDirectory, { recursive: true, force: true });
  });

  it("authenticates upload/download and enforces installed policy", async () => {
    const body = Buffer.alloc(64 * 1024, 7);
    const uploaded = await Effect.runPromise(streamClient.putStream(invocation, "bridge.bin", Stream.fromIterable([body]), body.length, "application/test"));
    created.add(uploaded.key);
    assert.equal(uploaded.contentType, "application/test");
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const download = yield* streamClient.getStream(invocation, "bridge.bin");
          return { metadata: download.metadata, chunks: yield* Stream.runCollect(download.stream) };
        }),
      ),
    );
    assert.deepEqual(Buffer.concat([...result.chunks].map((chunk) => Buffer.from(chunk))), body);
    assert.equal(result.metadata.size, body.length);
    const missing = await Effect.runPromiseExit(Effect.scoped(streamClient.getStream(invocation, "missing.bin")));
    assert.equal(Exit.isFailure(missing), true);
    const missingError = Option.getOrThrow(Cause.failureOption((missing as Exit.Failure<never, HostError>).cause));
    assert.equal(missingError.code, "storage_not_found");
    allowedManifest = false;
    const denied = await Effect.runPromiseExit(streamClient.putStream(invocation, "denied.bin", Stream.fromIterable([body]), body.length, "application/test"));
    assert.equal(Exit.isFailure(denied), true);
    const deniedError = Option.getOrThrow(Cause.failureOption((denied as Exit.Failure<never, HostError>).cause));
    assert.equal(deniedError.code, "plugin_policy_unavailable");
    allowedManifest = true;
  });

  it("rejects an invalid token and tampered invocation before upload", async () => {
    const invalid = createSocketStorageStreamClient({ socketPath, token: "wrong" });
    const rejected = await Effect.runPromiseExit(
      invalid.putStream(invocation, "unauthorized.bin", Stream.fromIterable([new Uint8Array([1])]), 1, "text/plain"),
    );
    invalid.close();
    assert.equal(Exit.isFailure(rejected), true);
    const invalidError = Option.getOrThrow(Cause.failureOption((rejected as Exit.Failure<never, HostError>).cause));
    assert.equal(invalidError.code, "rpc_authenticated");
    const tampered = { ...invocation, actor: { ...invocation.actor, workspaceId: "forged" } };
    const forged = await Effect.runPromiseExit(streamClient.putStream(tampered, "forged.bin", Stream.fromIterable([new Uint8Array([1])]), 1, "text/plain"));
    assert.equal(Exit.isFailure(forged), true);
    const forgedError = Option.getOrThrow(Cause.failureOption((forged as Exit.Failure<never, HostError>).cause));
    assert.equal(forgedError.code, "rpc_context");
  });
});

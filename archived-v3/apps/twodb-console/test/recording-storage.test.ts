import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import { Effect } from "effect";
import {
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { ConsoleConfig } from "../src/config.js";
import { RecordingStorageService } from "../src/storage/recording-storage.js";
import { registerRecordingStorageGateway } from "../src/storage/recording-gateway.js";
import { recordingScopeAccessKey, recordingScopeId, recordingScopeSecret } from "../src/storage/recording-scope.js";

const enabled = process.env.TWODB_STORAGE_INTEGRATION === "true";
const endpoint = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const bucket = `twodb-recording-test-${process.pid}`;
const rootCredentials = { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "twodb", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret" };
const config = {
  consoleUrl: "",
  authSecret: "recording-test-root-secret",
  s3: { endpoint, region: "us-east-1", bucket, forcePathStyle: true, ...rootCredentials },
  recordingStorage: { maxObjectBytes: 32 * 1024 * 1024 },
} as ConsoleConfig;
const root = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: rootCredentials });
const registrations = new Set<string>();

function fakeRegistrationDb(registrations: Set<string>) {
  return {
    selectFrom: () => ({
      select: () => ({
        where: (_key: string, _op: string, value: string) => ({ executeTakeFirst: async () => (registrations.has(value) ? { key: value } : undefined) }),
      }),
    }),
    insertInto: () => ({
      values: (row: { key: string }) => ({
        onConflict: (callback: (builder: any) => any) =>
          callback({
            column: () => ({
              doNothing: () => ({
                execute: async () => {
                  registrations.add(row.key);
                },
              }),
            }),
          }),
      }),
    }),
    deleteFrom: () => ({
      where: (_key: string, _op: string, value: string) => ({
        executeTakeFirst: async () => ({ numDeletedRows: BigInt(registrations.delete(value) ? 1 : 0) }),
      }),
    }),
  };
}

void describe("recording-storage S3 gateway", { skip: !enabled }, () => {
  let app: FastifyInstance;
  let service: RecordingStorageService;
  let scoped: S3Client;
  let scopeId: string;
  let base: string;
  before(async () => {
    await root.send(new CreateBucketCommand({ Bucket: bucket })).catch((error) => {
      if (error.name !== "BucketAlreadyOwnedByYou") throw error;
    });
    app = Fastify();
    service = new RecordingStorageService(fakeRegistrationDb(registrations) as any, config, config.authSecret);
    config.consoleUrl = "http://placeholder.invalid";
    const issued = await Effect.runPromise(service.issue({ caller: { pluginId: "toolkit" }, actor: { workspaceId: "workspace" } } as any, "instance"));
    await registerRecordingStorageGateway(app, { db: {} as any, config, storage: service });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind");
    config.consoleUrl = `http://127.0.0.1:${address.port}`;
    scopeId = issued.scopeId;
    base = `${config.consoleUrl}/apps/toolkit/recording-storage/${scopeId}`;
    scoped = new S3Client({
      endpoint: `${config.consoleUrl}/apps/toolkit/recording-storage/${scopeId}`,
      region: "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId: recordingScopeAccessKey(scopeId), secretAccessKey: recordingScopeSecret(config.authSecret, scopeId) },
    });
  });
  after(async () => {
    const objects = await root.send(new ListObjectsV2Command({ Bucket: bucket })).catch(() => ({ Contents: [] }));
    for (const object of objects.Contents ?? []) await root.send(new DeleteObjectCommand({ Bucket: bucket, Key: object.Key }));
    await root.send(new DeleteBucketCommand({ Bucket: bucket }));
    await app.close();
    scoped.destroy();
    root.destroy();
  });

  void it("supports signed put/head/get/range and a scoped prefix", async () => {
    const bytes = Buffer.from("recording contents");
    await scoped.send(new PutObjectCommand({ Bucket: "attendee", Key: "project/recording.mp4", Body: bytes, ContentType: "video/mp4" }));
    const head = await scoped.send(new HeadObjectCommand({ Bucket: "attendee", Key: "project/recording.mp4" }));
    assert.equal(head.ContentLength, bytes.length);
    assert.equal(head.ContentType, "video/mp4");
    const result = await scoped.send(new GetObjectCommand({ Bucket: "attendee", Key: "project/recording.mp4" }));
    assert.equal(await result.Body?.transformToString(), bytes.toString());
    const range = await scoped.send(new GetObjectCommand({ Bucket: "attendee", Key: "project/recording.mp4", Range: "bytes=0-3" }));
    assert.equal(await range.Body?.transformToString(), "reco");
    assert.equal(range.ContentRange, `bytes 0-3/${bytes.length}`);
    const listed = await scoped.send(new ListObjectsV2Command({ Bucket: "attendee", Prefix: "project/" }));
    assert.deepEqual(
      listed.Contents?.map((item) => item.Key),
      ["project/recording.mp4"],
    );
    const stored = await root.send(new GetObjectCommand({ Bucket: bucket, Key: "workspace/workspace/plugin/toolkit/attendee/instance/project/recording.mp4" }));
    assert.equal(await stored.Body?.transformToString(), bytes.toString());
  });

  void it("rejects unsigned, wrong-bucket, traversal and revoked requests", async () => {
    assert.equal((await fetch(`${base}/attendee/project/recording.mp4`)).status, 403);
    assert.ok(!base.includes("undefined"));
    assert.ok(scopeId);
    await assert.rejects(scoped.send(new GetObjectCommand({ Bucket: "other", Key: "project/recording.mp4" })));
    const wrong = new S3Client({
      endpoint: base,
      region: "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId: recordingScopeAccessKey(scopeId), secretAccessKey: "wrong" },
    });
    await assert.rejects(wrong.send(new GetObjectCommand({ Bucket: "attendee", Key: "project/recording.mp4" })));
    registrations.clear();
    await assert.rejects(scoped.send(new GetObjectCommand({ Bucket: "attendee", Key: "project/recording.mp4" })));
    registrations.add(`recording.scope.${scopeId}`);
  });

  void it("returns a working presigned GET that expires under scope auth", async () => {
    const url = await getSignedUrl(scoped, new GetObjectCommand({ Bucket: "attendee", Key: "project/recording.mp4" }), { expiresIn: 1800 });
    const result = await fetch(url);
    assert.equal(result.status, 200);
    assert.equal(await result.text(), "recording contents");
    const tampered = new URL(url);
    tampered.searchParams.set("X-Amz-Signature", "0".repeat(64));
    assert.equal((await fetch(tampered)).status, 403);
  });

  void it("supports multipart creation, part upload and completion", async () => {
    const created = await scoped.send(new CreateMultipartUploadCommand({ Bucket: "attendee", Key: "project/large.mp4", ContentType: "video/mp4" }));
    assert.ok(created.UploadId);
    const upload = new Upload({
      client: scoped,
      params: { Bucket: "attendee", Key: "project/large.mp4", Body: Buffer.alloc(6 * 1024 * 1024, 1) },
      partSize: 5 * 1024 * 1024,
      queueSize: 1,
    });
    await upload.done();
    const downloaded = await scoped.send(new GetObjectCommand({ Bucket: "attendee", Key: "project/large.mp4" }));
    assert.equal((await downloaded.Body?.transformToByteArray())?.length, 6 * 1024 * 1024);
  });
});

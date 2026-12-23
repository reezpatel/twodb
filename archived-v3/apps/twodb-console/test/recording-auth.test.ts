import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { RecordingStorageService } from "../src/storage/recording-storage.js";
import { recordingKey, recordingScopeAccessKey, recordingScopeId, recordingScopeSecret, parseRecordingScope } from "../src/storage/recording-scope.js";
import { verifyRecordingRequest } from "../src/storage/recording-auth.js";
import type { ConsoleConfig } from "../src/config.js";
import type { ConsoleDatabase } from "../src/db/schema.js";

const config = {
  consoleUrl: "https://console.example/",
  authSecret: "test-root",
  s3: {
    endpoint: "http://127.0.0.1:9000",
    region: "us-east-1",
    bucket: "private",
    forcePathStyle: true,
    accessKeyId: "master-not-issued",
    secretAccessKey: "master-not-issued",
  },
  recordingStorage: { maxObjectBytes: 1024 },
} as ConsoleConfig;
function db() {
  const rows = new Map<string, { key: string; value_json: string; updated_at: string }>();
  return {
    insertInto: () => ({
      values: (row: any) => ({
        onConflict: (callback: (builder: any) => any) =>
          callback({
            column: () => ({
              doNothing: () => ({
                execute: async () => {
                  if (!rows.has(row.key)) rows.set(row.key, row);
                },
              }),
            }),
          }),
      }),
    }),
    selectFrom: () => ({ select: () => ({ where: (_key: string, _op: string, key: string) => ({ executeTakeFirst: async () => rows.get(key) }) }) }),
    deleteFrom: () => ({
      where: (_key: string, _op: string, key: string) => ({ executeTakeFirst: async () => ({ numDeletedRows: BigInt(rows.delete(key) ? 1 : 0) }) }),
    }),
  } as unknown as ConsoleDatabase;
}
const invocation = (pluginId: string, workspaceId = "workspace") => ({ caller: { pluginId }, actor: { workspaceId } });

void describe("recording scope credentials", () => {
  void it("issues only Toolkit scoped credentials, not the master S3 credentials", async () => {
    const database = db();
    const service = new RecordingStorageService(database, config, config.authSecret);
    const issued = await Effect.runPromise(service.issue(invocation("toolkit") as any, "instance-1"));
    assert.equal(issued.bucket, "attendee");
    assert.equal(issued.endpoint, "https://console.example/apps/toolkit/recording-storage/" + issued.scopeId);
    assert.equal(issued.accessKeyId, recordingScopeAccessKey(issued.scopeId));
    assert.equal(issued.secretAccessKey, recordingScopeSecret(config.authSecret, issued.scopeId));
    assert.notEqual(issued.accessKeyId, config.s3.accessKeyId);
    assert.notEqual(issued.secretAccessKey, config.s3.secretAccessKey);
    assert.deepEqual(parseRecordingScope(issued.scopeId), { workspaceId: "workspace", instanceId: "instance-1", scopeId: issued.scopeId });
    assert.throws(() => recordingKey(parseRecordingScope(issued.scopeId), "../escape"));
    assert.throws(() => parseRecordingScope(issued.scopeId.slice(0, -1) + (issued.scopeId.endsWith("A") ? "B" : "A")));
    await assert.rejects(Effect.runPromise(service.issue(invocation("decode") as any, "instance-1")), /Only Toolkit/);
    assert.equal(await service.revoke(invocation("toolkit") as any, "instance-1"), true);
    await assert.rejects(service.authorize(issued.scopeId), /revoked/);
    await assert.rejects(service.revoke(invocation("decode") as any, "instance-1"), /Only Toolkit/);
  });

  void it("rejects expired signatures and signatures replayed against another scope", async () => {
    const scopeId = recordingScopeId("workspace", "instance-1");
    const client = new S3Client({
      endpoint: `https://console.example/apps/toolkit/recording-storage/${scopeId}`,
      region: "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId: recordingScopeAccessKey(scopeId), secretAccessKey: recordingScopeSecret(config.authSecret, scopeId) },
    });
    const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: "attendee", Key: "file" }), { expiresIn: 1 });
    const request = new Request(url);
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const raw = { url: request.url.replace(/^https?:\/\/[^/]+/, ""), method: "GET", headers };
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.throws(() => verifyRecordingRequest(raw, scopeId, config.authSecret), /Invalid or expired/);
    assert.throws(() => verifyRecordingRequest(raw, recordingScopeId("workspace", "instance-2"), config.authSecret), /Invalid or expired/);
    client.destroy();
  });
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { CreateBucketCommand, DeleteObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createSqliteDb } from "@twodb/core-data/db";
import { cleanupTestWorkDir } from "./test-utils.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Spawns a real console with dev auth against a private bucket; covers Spaces CRUD and the storage browser's root scoping. */
describe("console Spaces + storage browser", { skip: !enabled }, () => {
  it("manages Spaces and scopes storage to the workspace root (bucket root for superadmins)", { timeout: 120_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const consoleDir = path.join(root, "apps/twodb-console");
    const workDir = await fs.mkdtemp("/tmp/twodb-console-spaces-storage-");
    const bucket = `twodb-spaces-storage-test-${process.pid}`;
    const s3 = new S3Client({
      endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9000",
      region: process.env.S3_REGION ?? "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "twodb", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret" },
    });
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    const port = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") return reject(new Error("No test port"));
        server.close(() => resolve(address.port));
      });
    });
    let child: ChildProcess | undefined;
    const logs: string[] = [];
    const api = async (token: string | null, pathname: string, init: { method?: string; body?: unknown; raw?: Buffer; type?: string } = {}) => {
      const method = init.method ?? (init.body !== undefined || init.raw ? "POST" : "GET");
      const response = await fetch(`http://localhost:${port}${pathname}`, {
        method,
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(init.raw ? { "content-type": init.type ?? "application/octet-stream" } : init.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: init.raw ? new Uint8Array(init.raw) : init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
      const text = await response.text();
      let body: any = text;
      try {
        body = JSON.parse(text);
      } catch {
        /* raw body (download) */
      }
      return { status: response.status, body, headers: response.headers };
    };
    try {
      child = spawn(path.join(consoleDir, "node_modules/.bin/tsx"), [path.join(consoleDir, "src/index.ts")], {
        cwd: consoleDir,
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `spaces-storage-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: path.join(root, "plugins/demo"),
          PLUGIN_WATCH_LOCAL: "false",
          S3_BUCKET: bucket,
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      const capture = (chunk: Buffer) => logs.push(String(chunk));
      child.stdout?.on("data", capture);
      child.stderr?.on("data", capture);
      for (let attempt = 0; attempt < 150; attempt++) {
        try {
          if ((await api(null, "/healthz")).status === 200) break;
        } catch {
          /* starting */
        }
        await delay(200);
      }
      const boot = await api(null, "/api/dev/bootstrap", { method: "POST", body: {} });
      assert.equal(boot.status, 200, logs.join(""));
      const token = boot.body.accessToken as string;
      const workspaceId = boot.body.workspaceId as string;
      const defaultSpaceId = boot.body.spaceId as string;

      // --- Spaces -----------------------------------------------------------------------------------------
      const list = await api(token, `/api/spaces?workspaceId=${workspaceId}`);
      assert.equal(list.status, 200);
      assert.equal(list.body.spaces.length, 1);
      assert.equal(list.body.spaces[0].id, defaultSpaceId);
      assert.equal(list.body.spaces[0].isDefault, true);
      assert.equal(list.body.spaces[0].apiKeyCount, 0);
      assert.deepEqual(list.body.spaces[0].pluginIds, []);

      const created = await api(token, "/api/spaces", { body: { workspaceId, name: "  Research  " } });
      assert.equal(created.status, 201);
      assert.equal(created.body.space.name, "Research");
      const researchId = created.body.space.id as string;
      assert.equal((await api(token, "/api/spaces", { body: { workspaceId, name: "Research" } })).status, 409);
      assert.equal((await api(token, "/api/spaces", { body: { workspaceId, name: "" } })).status, 400);
      assert.equal((await api(token, "/api/spaces", { body: { workspaceId: "other-workspace", name: "x" } })).status, 403);

      // An API key narrowed to the new Space shows up as a reference.
      const key = await api(token, `/api/workspaces/${workspaceId}/api-keys`, { body: { name: "research-key", spaceIds: [researchId] } });
      assert.equal(key.status, 200, JSON.stringify(key.body));
      const keyPluginScoped = await api(token, `/api/workspaces/${workspaceId}/api-keys`, {
        body: { name: "research-plugin-key", spaceIds: [researchId], pluginIds: ["demo"] },
      });
      assert.equal(keyPluginScoped.status, 200, JSON.stringify(keyPluginScoped.body));
      const withRefs = await api(token, `/api/spaces?workspaceId=${workspaceId}`);
      const research = withRefs.body.spaces.find((space: any) => space.id === researchId);
      assert.equal(research.apiKeyCount, 2);
      assert.deepEqual(research.pluginIds, ["demo"]);
      assert.equal(withRefs.body.spaces.find((space: any) => space.id === defaultSpaceId).apiKeyCount, 0);

      const renamed = await api(token, `/api/spaces/${researchId}`, { method: "PATCH", body: { workspaceId, name: "Lab" } });
      assert.equal(renamed.status, 200);
      assert.equal(renamed.body.space.name, "Lab");
      assert.equal((await api(token, `/api/spaces/${researchId}`, { method: "PATCH", body: { workspaceId, name: "Lab" } })).status, 200, "rename to the same name is a no-op");
      assert.equal((await api(token, `/api/spaces/${defaultSpaceId}`, { method: "PATCH", body: { workspaceId, name: "nope" } })).status, 409, "default Space is protected");
      assert.equal((await api(token, `/api/spaces/${researchId}`, { method: "PATCH", body: { workspaceId: "other-workspace", name: "x" } })).status, 403);
      assert.equal((await api(token, `/api/spaces/missing`, { method: "PATCH", body: { workspaceId, name: "x" } })).status, 404);

      // --- Storage: workspace root --------------------------------------------------------------------
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `workspace/${workspaceId}/plugin/demo/notes/a.txt`, Body: "mine", ContentType: "text/plain" }));
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: "workspace/other-workspace/plugin/demo/secret.txt", Body: "theirs", ContentType: "text/plain" }));
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: "paintress/x/legacy.bin", Body: Buffer.from([1, 2, 3]), ContentType: "application/octet-stream" }));

      const info = await api(token, `/api/storage/info?workspaceId=${workspaceId}`);
      assert.equal(info.status, 200);
      assert.equal(info.body.root, "workspace");
      assert.equal(info.body.canWrite, true);
      assert.equal(info.body.bucket, bucket);
      assert.equal(info.body.workspacePrefix, `workspace/${workspaceId}/`);

      const top = await api(token, `/api/storage/objects?workspaceId=${workspaceId}`);
      assert.equal(top.status, 200);
      assert.equal(top.body.root, "workspace");
      assert.equal(top.body.prefix, "");
      assert.deepEqual(top.body.folders, ["plugin"]);
      assert.deepEqual(top.body.objects, []);

      const plugins = await api(token, `/api/storage/objects?workspaceId=${workspaceId}&prefix=plugin`);
      assert.deepEqual(plugins.body.folders, ["demo"]);
      const notes = await api(token, `/api/storage/objects?workspaceId=${workspaceId}&prefix=plugin/demo/notes`);
      assert.equal(notes.body.objects.length, 1);
      assert.equal(notes.body.objects[0].key, "plugin/demo/notes/a.txt");
      assert.equal(notes.body.objects[0].name, "a.txt");
      assert.equal(notes.body.objects[0].size, 4);
      assert.ok(notes.body.objects[0].lastModified);

      // The dev identity is seeded as superadmin; demote it to prove the bucket root is refused for plain members.
      const adminDb = createSqliteDb<{ console_user: { id: string; is_superadmin: number } }>({ file: path.join(workDir, "console", "control-plane.sqlite") });
      await adminDb.updateTable("console_user").set({ is_superadmin: 0 }).where("id", "=", boot.body.userId).execute();

      // Escapes: dot segments, absolute paths, the sibling workspace, and the bucket root as a non-superadmin.
      assert.equal((await api(token, `/api/storage/objects?workspaceId=${workspaceId}&prefix=plugin/demo/../../other-workspace`)).status, 400);
      assert.equal((await api(token, `/api/storage/objects?workspaceId=${workspaceId}&prefix=/workspace/other-workspace`)).status, 200, "leading slash is tolerated (relative prefix)");
      assert.equal((await api(token, `/api/storage/object?workspaceId=${workspaceId}&key=plugin/demo/../../other-workspace/plugin/demo/secret.txt`)).status, 400);
      assert.equal((await api(token, `/api/storage/object?workspaceId=${workspaceId}&key=../other-workspace/plugin/demo/secret.txt`)).status, 400);
      const otherList = await api(token, `/api/storage/objects?workspaceId=other-workspace`);
      assert.equal(otherList.status, 403, "not a member of that workspace");
      assert.equal((await api(token, `/api/storage/objects?workspaceId=${workspaceId}&root=bucket`)).status, 403, "the bucket root needs superadmin");

      // Download streams the bytes with the stored content type.
      const download = await api(token, `/api/storage/object?workspaceId=${workspaceId}&key=plugin/demo/notes/a.txt`);
      assert.equal(download.status, 200);
      assert.equal(download.body, "mine");
      assert.equal(download.headers.get("content-type"), "text/plain");
      assert.equal((await api(token, `/api/storage/object?workspaceId=${workspaceId}&key=plugin/demo/missing.txt`)).status, 404);

      // Upload under a nested prefix, then list it back and delete it.
      const upload = await api(token, `/api/storage/object?workspaceId=${workspaceId}&key=plugin/demo/uploads/hello.txt`, {
        method: "PUT",
        raw: Buffer.from("hello world"),
        type: "text/plain",
      });
      assert.equal(upload.status, 200, JSON.stringify(upload.body));
      assert.equal(upload.body.object.key, "plugin/demo/uploads/hello.txt");
      assert.equal(upload.body.object.size, 11);
      const uploads = await api(token, `/api/storage/objects?workspaceId=${workspaceId}&prefix=plugin/demo/uploads`);
      assert.deepEqual(
        uploads.body.objects.map((object: any) => object.name),
        ["hello.txt"],
      );
      // Keys are always under the workspace root, whatever the client sends.
      const escape = await api(token, `/api/storage/object?workspaceId=${workspaceId}&key=../other-workspace/plugin/demo/evil.txt`, { method: "PUT", raw: Buffer.from("x") });
      assert.equal(escape.status, 400);
      const bucketEscape = await api(token, `/api/storage/object?workspaceId=${workspaceId}&root=bucket&key=anything.txt`, { method: "PUT", raw: Buffer.from("x") });
      assert.equal(bucketEscape.status, 403);
      const rawKeys = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
      assert.equal(rawKeys.Contents?.some((entry) => entry.Key === "anything.txt"), false);
      assert.equal(rawKeys.Contents?.some((entry) => entry.Key?.includes("evil")), false);

      assert.equal((await api(token, `/api/storage/object?workspaceId=${workspaceId}&key=plugin/demo/uploads/hello.txt`, { method: "DELETE" })).status, 200);
      assert.equal((await api(token, `/api/storage/object?workspaceId=${workspaceId}&key=plugin/demo/uploads/hello.txt`)).status, 404);

      // --- Storage: bucket root (superadmin) -----------------------------------------------------------
      await adminDb.updateTable("console_user").set({ is_superadmin: 1 }).where("id", "=", boot.body.userId).execute();
      await adminDb.destroy();
      const superInfo = await api(token, `/api/storage/info?workspaceId=${workspaceId}&root=bucket`);
      assert.equal(superInfo.status, 200, JSON.stringify(superInfo.body));
      assert.equal(superInfo.body.root, "bucket");
      const bucketTop = await api(token, `/api/storage/objects?workspaceId=${workspaceId}&root=bucket`);
      assert.equal(bucketTop.status, 200);
      assert.deepEqual(bucketTop.body.folders.sort(), ["paintress", "workspace"]);
      const paintress = await api(token, `/api/storage/objects?workspaceId=${workspaceId}&root=bucket&prefix=paintress`);
      assert.deepEqual(paintress.body.folders, ["x"]);
      const legacy = await api(token, `/api/storage/objects?workspaceId=${workspaceId}&root=bucket&prefix=paintress/x/`);
      assert.equal(legacy.body.objects[0].name, "legacy.bin");
      const legacyDownload = await api(token, `/api/storage/object?workspaceId=${workspaceId}&root=bucket&key=paintress/x/legacy.bin`);
      assert.equal(legacyDownload.status, 200);
      // The dev identity IS a superadmin, so the bucket root is allowed; a plain member would have been refused above.

      // --- Deleting Spaces -------------------------------------------------------------------------------
      assert.equal((await api(token, `/api/spaces/${defaultSpaceId}?workspaceId=${workspaceId}`, { method: "DELETE" })).status, 409);
      assert.equal((await api(token, `/api/spaces/${researchId}?workspaceId=${workspaceId}`, { method: "DELETE" })).status, 200);
      assert.equal((await api(token, `/api/spaces/${researchId}?workspaceId=${workspaceId}`, { method: "DELETE" })).status, 404);
      const after = await api(token, `/api/spaces?workspaceId=${workspaceId}`);
      assert.equal(after.body.spaces.length, 1);
      // The key scoped to the deleted Space still exists (unchanged scope, one fewer Space in it).
      const keys = await api(token, `/api/workspaces/${workspaceId}/api-keys`);
      assert.equal(keys.body.keys.filter((k: any) => k.spaceIds.includes(researchId)).length, 2);

      // --- Audit trail --------------------------------------------------------------------------------
      const auditDb = createSqliteDb<{ audit_event: { action: string; metadata_json: string; actor_user_id: string | null } }>({
        file: path.join(workDir, "console", "control-plane.sqlite"),
      });
      try {
        const events = await auditDb.selectFrom("audit_event").select(["action", "metadata_json", "actor_user_id"]).execute();
        const actions = events.map((event) => event.action);
        for (const expected of ["space.created", "space.renamed", "storage.object_uploaded", "storage.object_deleted", "space.deleted"]) assert.ok(actions.includes(expected), `missing audit ${expected}`);
        const uploaded = events.find((event) => event.action === "storage.object_uploaded");
        assert.deepEqual(JSON.parse(uploaded!.metadata_json), { workspaceId, root: "workspace", key: "plugin/demo/uploads/hello.txt", size: 11 });
        assert.ok(events.every((event) => event.actor_user_id === boot.body.userId));
      } finally {
        await auditDb.destroy();
      }
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        try {
          if (child.pid) process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
        await once(child, "close");
      }
      const remaining = await s3.send(new ListObjectsV2Command({ Bucket: bucket })).catch(() => ({ Contents: [] }));
      for (const entry of remaining.Contents ?? []) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: entry.Key! })).catch(() => undefined);
      await cleanupTestWorkDir(workDir);
    }
  });
});

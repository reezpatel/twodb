import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

const b64 = (s: string) => Buffer.from(s).toString("base64");

describe("TwoDrive Effect plugin", { skip: !enabled }, () => {
  it(
    "runs the backend → storage → files lifecycle, trash, shares, app folders and the HTTP surfaces against the real runtime",
    { timeout: 240_000 },
    async () => {
      const root = path.resolve(import.meta.dirname, "../../..");
      const workDir = await fs.mkdtemp("/tmp/twodb-twodrive-test-");
      // Stage under a unique id: installing the real `twodrive` id would rotate the live plugin's PostgreSQL password.
      const staged = await stagePluginForTest(root, workDir, "plugins/twodrive", "TwoDrive (integration)");
      const pluginId = staged.pluginId;
      const port = await freePort();
      const localRoot = path.join(workDir, "local-backend");
      await fs.mkdir(localRoot, { recursive: true });
      let child: ChildProcess | undefined;
      let logs = "";
      try {
        child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
          cwd: path.join(root, "apps/twodb-console"),
          env: {
            ...process.env,
            WORK_DIR: workDir,
            AUTH_SECRET: `twodrive-test-${crypto.randomUUID()}`,
            DOMAIN: "localhost",
            CONSOLE_URL: `http://localhost:${port}`,
            HOST: "127.0.0.1",
            PORT: String(port),
            PUBLIC_SCHEME: "http",
            TWODB_DEV_AUTH: "true",
            PRE_INSTALL_PLUGIN: staged.source,
            PLUGIN_WATCH_LOCAL: "false",
            POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
            S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
            S3_REGION: "us-east-1",
            S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
            S3_ACCESS_KEY_ID: "twodb",
            S3_SECRET_ACCESS_KEY: "twodb-secret",
            S3_FORCE_PATH_STYLE: "true",
          },
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        });
        child.stdout?.on("data", (chunk) => {
          logs += chunk;
        });
        child.stderr?.on("data", (chunk) => {
          logs += chunk;
        });
        const request = async (
          pathname: string,
          options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string>; raw?: Buffer } = {},
        ) => {
          const response = await fetch(`http://localhost:${port}${pathname}`, {
            method: options.method ?? (options.body === undefined && options.raw === undefined ? "GET" : "POST"),
            headers: {
              ...(options.body === undefined ? {} : { "content-type": "application/json" }),
              ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
              ...(options.headers ?? {}),
            },
            body: (options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body))) as any,
          });
          const text = await response.text();
          let body: any = text;
          try {
            body = JSON.parse(text);
          } catch {
            /* text */
          }
          return { status: response.status, body, headers: response.headers };
        };
        let identity: any;
        for (let attempt = 0; attempt < 300; attempt++) {
          const response = await request("/api/dev/bootstrap", { method: "POST", body: {} }).catch(() => null);
          if (response?.status === 200) {
            identity = response.body;
            break;
          }
          if (child.exitCode !== null) break;
          await delay(100);
        }
        assert.ok(identity?.accessToken, logs.slice(-12_000));
        const token = identity.accessToken as string;
        const workspaceId = identity.workspaceId as string;
        const spaceId = identity.spaceId as string;
        const invoke = async (method: string, payload: unknown = {}) => {
          const response = await request(`/api/plugins/${pluginId}/${method}`, {
            token,
            body: { workspaceId, spaceIds: [spaceId], allSpaces: false, payload },
          });
          assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
          assert.ok(
            response.body && typeof response.body === "object" && "value" in response.body,
            `${method}: unexpected envelope ${JSON.stringify(response.body)}`,
          );
          return response.body.value;
        };
        /** Invokes and asserts the typed failure code (HTTP status follows the console's code → status mapping). */
        const failsWith = async (method: string, payload: unknown, code: string, status: number) => {
          const response = await request(`/api/plugins/${pluginId}/${method}`, {
            token,
            body: { workspaceId, spaceIds: [spaceId], allSpaces: false, payload },
          });
          assert.equal(response.status, status, `${method}: ${JSON.stringify(response.body)}`);
          assert.equal(response.body.code, code, `${method}: ${JSON.stringify(response.body)}`);
        };

        // A fresh workspace needs no backend configuration. Console-managed
        // object storage and its default drive are provisioned on first use.
        const initial = (await Promise.all(Array.from({ length: 4 }, () => invoke("backends.list"))))[0];
        assert.equal(initial.backends.length, 1);
        assert.equal(initial.backends[0].name, "console-default-storage");
        assert.equal(initial.backends[0].type, "s3");
        assert.deepEqual(initial.backends[0].config, { provider: "console" });
        assert.equal(initial.storages.length, 1);
        assert.equal(initial.storages[0].name, "Console storage");
        assert.equal(initial.storages[0].isDefault, true);
        assert.deepEqual(await invoke("backends.list"), initial, "automatic provisioning is idempotent");
        const defaultDrive = initial.storages[0];

        // --- backends: local + Console-managed S3, secret-free config, name uniqueness --------------------
        await failsWith("backends.create", { name: "Empty path", type: "local", config: {} }, "invalid_input", 400);
        const local = await invoke("backends.create", { name: "Local Disk", type: "local", config: { rootPath: localRoot } });
        assert.equal(local.name, "local disk");
        assert.equal(local.type, "local");
        const s3 = await invoke("backends.create", {
          name: "console-s3",
          type: "s3",
          config: { endpoint: "http://unused.example", bucket: "unused", accessKeyId: "unused", secretAccessKey: "must-not-be-persisted" },
        });
        assert.equal(s3.type, "s3");
        assert.deepEqual(s3.config, { provider: "console" }, "S3 provisioning belongs to the console, not TwoDrive credentials");
        assert.equal(JSON.stringify(s3).includes("must-not-be-persisted"), false, "S3 credentials are neither used nor returned");
        assert.equal((await invoke("backends.test", { id: s3.id })).ok, true);
        await failsWith("backends.create", { name: "console-s3", type: "local", config: { rootPath: localRoot } }, "name_taken", 409);
        await failsWith("backends.update", { id: s3.id, config: { endpoint: "http://localhost:1" } }, "invalid_input", 400);
        const consoleS3 = new S3Client({
          endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9000",
          region: "us-east-1",
          forcePathStyle: true,
          credentials: { accessKeyId: "twodb", secretAccessKey: "twodb-secret" },
        });

        // --- virtual storages: default for app files, prefix uniqueness --------------------------------------
        const drive = await invoke("storages.create", { name: "Drive", backendId: local.id, setAsDefault: true });
        assert.equal(drive.isDefault, true);
        assert.equal(drive.prefix, "drive");
        const cloud = await invoke("storages.create", { name: "Cloud" });
        assert.equal(cloud.backendId, initial.backends[0].id, "new drives default to Console-managed storage");
        const secondCloud = await invoke("storages.create", { name: "Another cloud", backendId: initial.backends[0].id });
        assert.equal(secondCloud.backendId, initial.backends[0].id);
        assert.equal(cloud.isDefault, false);
        const secondDrive = await invoke("storages.create", { name: "Second drive", backendId: s3.id, setAsDefault: true });
        assert.equal(secondDrive.isDefault, true);
        const restoredDefault = await invoke("storages.setDefault", { id: defaultDrive.id });
        assert.equal(restoredDefault.id, defaultDrive.id);
        await invoke("storages.delete", { id: secondCloud.id });
        await failsWith("storages.create", { name: "Other", backendId: local.id, prefix: "drive" }, "name_taken", 409);
        const tree = await invoke("backends.list");
        assert.equal(tree.backends.length, 3);
        assert.equal(tree.storages.length, 4);
        assert.equal(tree.storages.find((s: any) => s.id === defaultDrive.id).isDefault, true);
        await invoke("storages.setDefault", { id: secondDrive.id });
        assert.equal(
          (await invoke("backends.list")).storages.find((s: any) => s.id === secondDrive.id).isDefault,
          true,
          "an existing user-selected default is preserved",
        );
        await invoke("storages.setDefault", { id: defaultDrive.id });

        // --- folders + files on the local backend ------------------------------------------------------------
        const folder = await invoke("folders.create", { storageId: drive.id, path: "docs/2026" });
        assert.equal(folder.type, "folder");
        assert.equal(folder.path, "docs/2026");
        const rootListing = await invoke("entries.list", { storageId: drive.id });
        assert.deepEqual(
          rootListing.entries.map((e: any) => e.name),
          ["docs"],
          "only direct children are listed",
        );
        const uploaded = await invoke("entries.upload", {
          storageId: drive.id,
          path: "docs/2026/notes.txt",
          contentBase64: b64("hello drive"),
          contentType: "text/plain",
        });
        assert.equal(uploaded.size, 11);
        assert.equal(uploaded.previewType, "text");
        assert.equal(uploaded.etag?.length, 32);
        const downloaded = await invoke("entries.download", { storageId: drive.id, path: "docs/2026/notes.txt" });
        assert.equal(Buffer.from(downloaded.contentBase64, "base64").toString(), "hello drive");
        assert.equal(downloaded.contentType, "text/plain");
        assert.equal(
          await fs.readFile(path.join(localRoot, "drive/docs/2026/notes.txt"), "utf8"),
          "hello drive",
          "bytes land under the storage prefix on the backend",
        );
        const deep = await invoke("entries.list", { storageId: drive.id, path: "docs" });
        assert.deepEqual(
          deep.entries.map((e: any) => e.path),
          ["docs/2026"],
        );

        // --- rename / move / copy ------------------------------------------------------------------------------
        const renamed = await invoke("entries.rename", { storageId: drive.id, path: "docs/2026/notes.txt", newName: "todo.txt" });
        assert.equal(renamed.path, "docs/2026/todo.txt");
        await invoke("entries.move", { storageId: drive.id, from: "docs/2026/todo.txt", to: "todo.txt" });
        await invoke("entries.copy", { storageId: drive.id, from: "todo.txt", to: "docs/todo copy.txt" });
        const copy = await invoke("entries.download", { storageId: drive.id, path: "docs/todo copy.txt" });
        assert.equal(Buffer.from(copy.contentBase64, "base64").toString(), "hello drive");
        await invoke("entries.move", { storageId: drive.id, from: "docs", to: "archive" });
        const movedFolder = await invoke("entries.list", { storageId: drive.id, path: "archive" });
        assert.deepEqual(
          movedFolder.entries.map((e: any) => e.path),
          ["archive/2026", "archive/todo copy.txt"],
          "a folder move carries its descendants",
        );

        // --- trash / restore / purge -----------------------------------------------------------------------------
        await invoke("entries.trash", { storageId: drive.id, paths: ["archive"] });
        assert.deepEqual(
          (await invoke("entries.list", { storageId: drive.id })).entries.map((e: any) => e.name),
          ["todo.txt"],
        );
        const trashed = await invoke("entries.list", { storageId: drive.id, trash: true });
        assert.equal(trashed.entries.length, 3, "folder + descendants are trashed together");
        assert.ok(trashed.entries.every((e: any) => e.deleted));
        await invoke("entries.restore", { storageId: drive.id, ids: [trashed.entries.find((e: any) => e.path === "archive").id] });
        assert.equal((await invoke("entries.list", { storageId: drive.id, trash: true })).entries.length, 0, "restoring the folder restores its descendants");
        await invoke("entries.trash", { storageId: drive.id, paths: ["archive"] });
        const purged = await invoke("entries.purge", { storageId: drive.id, paths: ["archive"] });
        assert.equal(purged.deleted, 3);
        await assert.rejects(fs.stat(path.join(localRoot, "drive/archive")), "purging removes the bytes");
        await invoke("entries.trash", { storageId: drive.id, paths: ["todo.txt"] });
        assert.equal((await invoke("entries.emptyTrash", { storageId: drive.id })).deleted, 1);

        // --- search / recent -------------------------------------------------------------------------------------
        await invoke("entries.upload", { storageId: drive.id, path: "invoices/acme-2026.pdf", contentBase64: b64("%PDF-1.4"), contentType: "application/pdf" });
        assert.deepEqual(
          (await invoke("entries.search", { storageId: drive.id, query: "ACME" })).entries.map((e: any) => e.name),
          ["acme-2026.pdf"],
        );
        assert.equal((await invoke("entries.recent", { storageId: drive.id })).entries[0].previewType, "pdf");

        // --- Console-managed S3 backend round trip (real object storage) ----------------------------------
        const consoleFileContent = "from console";
        const cloudFile = await invoke("entries.upload", {
          storageId: cloud.id,
          path: "bin.dat",
          contentBase64: b64(consoleFileContent),
          contentType: "application/octet-stream",
        });
        assert.equal(cloudFile.size, Buffer.byteLength(consoleFileContent));
        const consoleObjectKey = `workspace/${workspaceId}/plugin/${pluginId}/backends/${cloud.backendId}/cloud/bin.dat`;
        const storedObject = await consoleS3.send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET ?? "twodb", Key: consoleObjectKey }));
        assert.equal(await storedObject.Body?.transformToString(), consoleFileContent, "TwoDrive uses the console-provided bucket and scoped prefix");
        assert.equal(
          Buffer.from((await invoke("entries.download", { storageId: cloud.id, path: "bin.dat" })).contentBase64, "base64").toString(),
          consoleFileContent,
        );

        // --- shares ---------------------------------------------------------------------------------------------
        const share = await invoke("shares.create", { storageId: drive.id, path: "invoices/acme-2026.pdf", expiresAt: "2099-01-01T00:00:00.000Z" });
        assert.match(share.url, new RegExp(`^/apps/${pluginId}/shares/`));
        assert.equal((await invoke("shares.list", { storageId: drive.id })).shares[0].token, share.token);
        await invoke("shares.revoke", { storageId: drive.id, token: share.token });
        assert.equal((await invoke("shares.list", { storageId: drive.id })).shares.length, 0);

        // --- app folders: default storage, per-app override, no default ----------------------------------------
        const resolved = await invoke("appFiles.resolve", { appId: "TwoMail" });
        assert.equal(resolved.storageId, defaultDrive.id);
        assert.equal(resolved.folder, "twomail");
        await invoke("appFiles.put", { appId: "twomail", path: "attachments/a.txt", contentBase64: b64("mail attachment"), contentType: "text/plain" });
        assert.equal(
          Buffer.from((await invoke("appFiles.get", { appId: "twomail", path: "attachments/a.txt" })).contentBase64, "base64").toString(),
          "mail attachment",
        );
        assert.deepEqual(
          (await invoke("appFiles.list", { appId: "twomail", recursive: true })).entries.map((e: any) => e.path),
          ["attachments", "attachments/a.txt"],
        );
        await invoke("appFiles.move", { appId: "twomail", path: "attachments/a.txt", to: "archive/a.txt" });
        await invoke("appFiles.delete", { appId: "twomail", path: "archive/a.txt" });
        await invoke("overrides.set", { appId: "twomail", storageId: cloud.id });
        assert.equal((await invoke("appFiles.resolve", { appId: "twomail" })).storageId, cloud.id);
        assert.equal((await invoke("overrides.list")).overrides[0].appId, "twomail");
        await invoke("overrides.set", { appId: "twomail", storageId: null });
        await invoke("storages.setDefault", { id: null });
        const fallback = await invoke("appFiles.resolve", { appId: "twomail" });
        assert.equal(fallback.storageId, defaultDrive.id, "app files use the Console-managed default without a separate setup step");
        await invoke("storages.setDefault", { id: drive.id });

        // --- access keys + the S3-compatible surface over the API-key gateway ----------------------------------
        const key = await invoke("accessKeys.create", { storageId: cloud.id, label: "rclone" });
        assert.match(key.accessKeyId, /^TD/);
        assert.ok(key.secretAccessKey.length >= 16);
        assert.equal((await invoke("accessKeys.list", { storageId: cloud.id })).keys.length, 1);
        const made = await request(`/api/workspaces/${workspaceId}/api-keys`, { token, body: { name: "sdk", spaceIds: [spaceId], pluginIds: [pluginId] } });
        assert.equal(made.status, 200, JSON.stringify(made.body));
        const apiKey = made.body.key as string;
        const gw = `http://localhost:${port}/apps/${pluginId}`;
        const s3Headers = { authorization: `Bearer ${apiKey}`, "x-amz-access-key-id": key.accessKeyId, "x-amz-secret": key.secretAccessKey };
        const denied = await fetch(`${gw}/s3/${cloud.id}/x`, {
          headers: { authorization: `Bearer ${apiKey}`, "x-amz-access-key-id": key.accessKeyId, "x-amz-secret": "wrong" },
        });
        assert.equal(denied.status, 403);
        const put = await fetch(`${gw}/s3/${cloud.id}/via-s3.txt`, {
          method: "PUT",
          headers: { ...s3Headers, "content-type": "text/plain" },
          body: "put through the s3 surface",
        });
        assert.equal(put.status, 200, await put.text());
        const got = await fetch(`${gw}/s3/${cloud.id}/via-s3.txt`, { headers: s3Headers });
        assert.equal(await got.text(), "put through the s3 surface");
        const list = await fetch(`${gw}/s3/${cloud.id}?prefix=via`, { headers: s3Headers });
        const xml = await list.text();
        assert.match(xml, /<ListBucketResult>/);
        assert.match(xml, /<Key>via-s3\.txt<\/Key>/);
        assert.equal((await fetch(`${gw}/s3/${cloud.id}/via-s3.txt`, { method: "DELETE", headers: s3Headers })).status, 204);
        assert.equal((await fetch(`${gw}/s3/${cloud.id}/via-s3.txt`, { headers: s3Headers })).status, 404);
        await invoke("accessKeys.delete", { storageId: cloud.id, id: key.id });
        assert.equal((await fetch(`${gw}/s3/${cloud.id}`, { headers: s3Headers })).status, 403, "a revoked key no longer authenticates");

        // --- app-file API over the gateway (raw bytes) -----------------------------------------------------------
        const appPut = await fetch(`${gw}/app/objects/attachments/raw.bin`, {
          method: "PUT",
          headers: { authorization: `Bearer ${apiKey}`, "x-twodb-app": "twomail", "content-type": "application/octet-stream" },
          body: Buffer.from([0, 1, 2, 255]),
        });
        assert.equal(appPut.status, 200, await appPut.text());
        const appGet = await fetch(`${gw}/app/objects/attachments/raw.bin`, { headers: { authorization: `Bearer ${apiKey}`, "x-twodb-app": "twomail" } });
        assert.deepEqual(Buffer.from(await appGet.arrayBuffer()), Buffer.from([0, 1, 2, 255]));
        assert.equal((await fetch(`${gw}/app/objects/x`, { headers: { authorization: `Bearer ${apiKey}` } })).status, 400, "x-twodb-app is required");

        // --- share-link download over the gateway ---------------------------------------------------------------
        const shared = await invoke("shares.create", { storageId: drive.id, path: "invoices/acme-2026.pdf" });
        const shareRes = await fetch(`${gw}${shared.url.slice(`/apps/${pluginId}`.length)}`, { headers: { authorization: `Bearer ${apiKey}` } });
        assert.equal(shareRes.status, 200);
        assert.equal(await shareRes.text(), "%PDF-1.4");

        // --- storage + backend deletion rules --------------------------------------------------------------------
        await failsWith("backends.delete", { id: local.id }, "in_use", 409);
        await invoke("storages.delete", { id: cloud.id, hardDelete: true });
        await invoke("storages.delete", { id: secondDrive.id });
        await invoke("storages.delete", { id: drive.id });
        await invoke("storages.setDefault", { id: defaultDrive.id });
        await assert.rejects(
          consoleS3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET ?? "twodb", Key: consoleObjectKey })),
          "hard delete uses console object storage",
        );
        consoleS3.destroy();
        assert.equal((await invoke("backends.list")).storages.length, 1);
        await invoke("backends.delete", { id: s3.id });
        const afterCleanup = await invoke("backends.list");
        assert.equal(afterCleanup.backends.length, 2, "Console storage and the unused local backend remain");
        assert.equal(
          afterCleanup.backends.some((backend: any) => backend.id === initial.backends[0].id),
          true,
        );
        assert.equal(afterCleanup.storages.length, 1);
        assert.equal(afterCleanup.storages[0].id, defaultDrive.id);
      } finally {
        if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
        await cleanupTestWorkDir(workDir);
      }
    },
  );
});

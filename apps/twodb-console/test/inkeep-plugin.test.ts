import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

describe("Inkeep Effect plugin", { skip: !enabled }, () => {
  it("runs the boards/pins/bookmarks/sync lifecycle, metadata errors and scoping against the real runtime", { timeout: 240_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-inkeep-test-");
    // Stage under a unique id: installing the real `inkeep` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/inkeep", "Inkeep (integration)");
    const pluginId = staged.pluginId;
    const port = await freePort();
    let child: ChildProcess | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `inkeep-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged.source,
          PLUGIN_WATCH_LOCAL: "false",
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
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
      const request = async (pathname: string, options: { method?: string; token?: string; body?: unknown } = {}) => {
        const response = await fetch(`http://localhost:${port}${pathname}`, {
          method: options.method ?? (options.body === undefined ? "GET" : "POST"),
          headers: {
            ...(options.body === undefined ? {} : { "content-type": "application/json" }),
            ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });
        const text = await response.text();
        let body: any = text;
        try {
          body = JSON.parse(text);
        } catch {
          /* text */
        }
        return { status: response.status, body };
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
      const raw = (method: string, payload: unknown = {}, spaces: string[] = [spaceId]) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: spaces, allSpaces: spaces.length === 0, payload } });
      const invoke = async (method: string, payload: unknown = {}, spaces?: string[]) => {
        const response = await raw(method, payload, spaces);
        assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
        assert.ok(
          response.body && typeof response.body === "object" && "value" in response.body,
          `${method}: unexpected envelope ${JSON.stringify(response.body)}`,
        );
        return response.body.value;
      };

      // --- boards CRUD ----------------------------------------------------------------------
      const board = await invoke("boards.create", { name: "Design", description: "Prettier things" });
      assert.equal(board.name, "Design");
      assert.equal(board.pinCount, 0);
      const boards = await invoke("boards.list");
      assert.equal(boards.length, 1);
      assert.equal(boards[0].id, board.id);

      const renamed = await invoke("boards.update", { id: board.id, name: "Design inspiration" });
      assert.equal(renamed.name, "Design inspiration");

      const badBoard = await raw("boards.update", { id: "brd_missing", name: "x" });
      assert.equal(badBoard.status, 404, `missing board must 404: ${JSON.stringify(badBoard.body)}`);

      // space guard: a foreign-but-selected Space outside the actor's set is refused
      const foreignBoard = await raw("boards.create", { name: "Nope", spaceId: "space_foreign" });
      assert.equal(foreignBoard.status, 403, `space_forbidden expected: ${JSON.stringify(foreignBoard.body)}`);

      // --- pins: bad URL lands as status=error, never a hard failure ------------------------
      const pin = await invoke("pins.create", { boardId: board.id, url: "nonexistent.invalid" });
      assert.equal(pin.boardId, board.id);
      assert.equal(pin.status, "error", `unresolvable URL must record status=error: ${JSON.stringify(pin)}`);
      assert.ok(pin.fetchError);

      const pins = await invoke("pins.list", { boardId: board.id });
      assert.equal(pins.length, 1);

      const got = await invoke("pins.get", { id: pin.id });
      assert.equal(got.id, pin.id);
      assert.deepEqual(got.tags, []);

      // --- pin edit + tags -------------------------------------------------------------------
      const edited = await invoke("pins.update", { id: pin.id, title: "Overridden", note: "kept", tags: ["Design", "design", ""] });
      assert.equal(edited.title, "Overridden");
      assert.equal(edited.note, "kept");
      assert.deepEqual(edited.tags, ["design"], "tags are normalized (lowercased, deduped, empty dropped)");

      const tags = await invoke("tags.list");
      assert.ok(tags.some((t: any) => t.tag === "design" && t.count === 1));

      const refreshed = await invoke("pins.refresh", { id: pin.id });
      assert.equal(refreshed.status, "error");

      // --- settings + share.save (default board resolution) -----------------------------------
      const set = await invoke("settings.update", { defaultBoardId: board.id });
      assert.equal(set.defaultBoardId, board.id);
      const shared = await invoke("share.save", { url: "shared.invalid" });
      assert.equal(shared.boardId, board.id);
      assert.equal(shared.status, "error", "metadata fetch fails (unresolvable host) but the pin is kept");
      const afterShare = await invoke("pins.list", { boardId: board.id });
      assert.equal(afterShare.length, 2);

      // --- pins.delete ------------------------------------------------------------------------
      const deleted = await invoke("pins.delete", { id: shared.id });
      assert.deepEqual(deleted, { ok: true });
      const afterDelete = await invoke("pins.list", { boardId: board.id });
      assert.equal(afterDelete.length, 1);

      // --- metadata.preview fails cleanly for a bad URL ----------------------------------------
      // (the console maps the non-retryable fetch_failed code to HTTP 400 — its convention for
      // plugin-domain rejections; the code in the body carries the detail)
      const preview = await raw("metadata.preview", { url: "nonexistent.invalid" });
      assert.equal(preview.status, 400, `fetch_failed must surface: ${JSON.stringify(preview.body)}`);
      assert.equal(preview.body.error, "fetch_failed");

      // --- bookmark folders ------------------------------------------------------------------
      const folder = await invoke("folders.create", { name: "Reading" });
      assert.equal(folder.name, "Reading");
      assert.equal(folder.parentId, null);
      const childFolder = await invoke("folders.create", { name: "Articles", parentId: folder.id });
      assert.equal(childFolder.parentId, folder.id);

      const folders = await invoke("folders.list");
      assert.ok(folders.length >= 3, "Reading + Articles + the Deleted system folder");
      assert.ok(folders.some((f: any) => f.systemKind === "deleted"), "folders.list lazily creates the Deleted system folder");

      const cycle = await raw("folders.update", { id: folder.id, parentId: childFolder.id });
      assert.equal(cycle.status, 400, `cycle must be rejected: ${JSON.stringify(cycle.body)}`);

      const moved = await invoke("folders.move", { id: childFolder.id, parentId: null, position: 5 });
      assert.equal(moved.parentId, null);

      // --- bookmarks (metadata best-effort: kept even though the fetch fails) -----------------
      const bookmark = await invoke("bookmarks.create", { url: "example.invalid/page", folderId: folder.id, title: "Manual title" });
      assert.equal(bookmark.title, "Manual title");
      assert.equal(bookmark.hasFavicon, false);
      const bookmark2 = await invoke("bookmarks.create", { url: "example.invalid/2" });
      assert.equal(bookmark2.folderId, null);

      const inFolder = await invoke("bookmarks.list", { folderId: folder.id });
      assert.equal(inFolder.length, 1);
      const unfiled = await invoke("bookmarks.list", { folderId: "unfiled" });
      assert.equal(unfiled.length, 1);
      const allBookmarks = await invoke("bookmarks.list");
      assert.equal(allBookmarks.length, 2);

      const editedBookmark = await invoke("bookmarks.update", { id: bookmark.id, title: "Renamed" });
      assert.equal(editedBookmark.title, "Renamed");

      // --- sync: change feed + idempotent push + soft delete + restore -------------------------
      const initial = await invoke("sync.changes", { since: 0 });
      assert.equal(initial.full, true);
      assert.ok(initial.rev > 0);
      assert.ok(initial.deletedFolderId);
      assert.ok(initial.folders.some((f: any) => f.id === folder.id && !f.deleted));

      const clientId = "sync-client-000000000000001";
      const push1 = await invoke("sync.push", {
        ops: [
          { op: "createFolder", id: clientId, name: "From browser", parentId: null, position: 1 },
          { op: "createBookmark", id: clientId + "b", url: "https://example.com/", folderId: null, title: "Browser bookmark" },
        ],
      });
      assert.deepEqual(push1.errors, []);

      // retried push is a no-op (idempotent)
      const push2 = await invoke("sync.push", {
        ops: [
          { op: "createFolder", id: clientId, name: "From browser", parentId: null, position: 1 },
          { op: "createBookmark", id: clientId + "b", url: "https://example.com/", folderId: null, title: "Browser bookmark" },
        ],
      });
      assert.deepEqual(push2.errors, []);
      const afterRetry = await invoke("bookmarks.list");
      assert.equal(afterRetry.filter((b: any) => b.id === clientId + "b").length, 1, "retried push must not duplicate");

      // invalid op reports {index, error} without failing the batch
      const badPush = await invoke("sync.push", {
        ops: [
          { op: "createBookmark", id: "short", url: "https://example.com/", folderId: null },
          { op: "createBookmark", id: "sync-client-000000000000002", url: "https://example.org/", folderId: null },
        ],
      });
      assert.equal(badPush.errors.length, 1);
      assert.equal(badPush.errors[0].index, 0);

      // browser delete = soft delete into Deleted; feed reports deleted:true
      await invoke("sync.push", { ops: [{ op: "deleteBookmark", id: clientId + "b" }] });
      const feed = await invoke("sync.changes", { since: initial.rev });
      const gone = feed.bookmarks.find((b: any) => b.id === clientId + "b");
      assert.ok(gone, "deleted bookmark must appear in the incremental feed");
      assert.equal(gone.deleted, true);

      // restore brings it back
      const restore = await invoke("sync.restore", { bookmarkIds: [clientId + "b"] });
      assert.equal(restore.restored, 1);
      const restored = await invoke("bookmarks.list");
      const back = restored.find((b: any) => b.id === clientId + "b");
      assert.ok(back, "restored bookmark is live again");

      // purge of a live (restored) id is a no-op; soft-delete first, then purge it
      await invoke("sync.push", { ops: [{ op: "deleteBookmark", id: clientId + "b" }] });
      const purged = await invoke("sync.purge", { bookmarkIds: [clientId + "b"] });
      assert.equal(purged.purged, 1);
      const afterPurge = await invoke("bookmarks.list");
      assert.ok(!afterPurge.some((b: any) => b.id === clientId + "b"), "purged bookmark is gone for good");
      // --- workspace scoping: data is per-workspace (the plugin never sees another workspace's
      // rows — the console guarantees it by signing invocations with the caller's workspace) ----
      const stillMine = await invoke("boards.list", [], ["foreign-space"]);
      assert.equal(stillMine.length, 1, "boards are workspace-scoped, not Space-scoped (legacy semantics kept)");

      // --- binary assets: media pin + the gateway envelope route -------------------------------
      const mediaPin = await invoke("pins.create", {
        boardId: board.id,
        title: "Tiny media pin",
        mediaBase64: Buffer.from("inkeep-media-bytes").toString("base64"),
        mediaContentType: "image/png",
      });
      assert.equal(mediaPin.hasMedia, true);
      assert.equal(mediaPin.mediaContentType, "image/png");

      const apiKey = await request(`/api/workspaces/${workspaceId}/api-keys`, {
        token,
        body: { name: "Inkeep REST integration", spaceIds: [spaceId], pluginIds: [pluginId] },
      });
      assert.equal(apiKey.status, 200, JSON.stringify(apiKey.body));

      const asset = await fetch(`http://localhost:${port}/apps/${pluginId}/pins/${mediaPin.id}/media`, {
        headers: { "x-api-key": apiKey.body.key },
      });
      assert.equal(asset.status, 200, `asset route must stream: ${asset.status}`);
      assert.equal(asset.headers.get("content-type"), "image/png");
      assert.equal((await asset.arrayBuffer()).byteLength, Buffer.from("inkeep-media-bytes").length);

      const missing = await fetch(`http://localhost:${port}/apps/${pluginId}/pins/${pin.id}/image`, {
        headers: { "x-api-key": apiKey.body.key },
      });
      assert.equal(missing.status, 404, "a pin with no image must 404 (fetch failed for the bad URL)");

      // --- presigned direct upload: reserve → PUT straight to object storage → attach by uploadId ----
      // The plugin never sees the bytes; it verifies the object (exact key, size, type) before attaching.
      const gateway = async (key: string, route: string, body?: unknown, method = body === undefined ? "GET" : "POST") => request(`/apps/${pluginId}${route}`, { token: key, body, method });
      const uploadBytes = Buffer.from(`presigned-media-${crypto.randomUUID()}`);
      const reservation = await gateway(apiKey.body.key, "/uploads", { contentType: "image/png", size: uploadBytes.length });
      assert.equal(reservation.status, 200, JSON.stringify(reservation.body));
      assert.match(reservation.body.uploadUrl, /^https?:\/\//, "reservation carries a presigned PUT url");
      assert.equal(reservation.body.headers["content-type"], "image/png", "the PUT must send the signed content type");
      assert.equal(reservation.body.size, uploadBytes.length);

      // Attaching before the PUT lands must fail — `pending` is not proof the object exists.
      const premature = await gateway(apiKey.body.key, "/pins", { boardId: board.id, mediaUploadId: reservation.body.uploadId, title: "premature" });
      // Plugin-thrown typed failures must keep their code through the API-key gateway (a 5xx here would make
      // the Android outbox retry a request that can never succeed).
      assert.equal(premature.status, 400, JSON.stringify(premature.body));
      assert.equal(premature.body.error.code, "invalid_input");
      assert.match(premature.body.error.message, /upload_incomplete/);
      assert.equal((await gateway(apiKey.body.key, "/pins", { boardId: board.id })).status, 400, "plugin invalid_input → 400");
      assert.equal((await gateway(apiKey.body.key, "/pins/does-not-exist")).status, 404, "plugin not_found → 404");

      // The signed PUT carries no API key: exactly what a phone will do.
      const put = await fetch(reservation.body.uploadUrl, { method: "PUT", headers: reservation.body.headers, body: uploadBytes });
      assert.equal(put.status, 200, `presigned PUT: ${put.status} ${await put.text().catch(() => "")}`);

      const directPin = await gateway(apiKey.body.key, "/pins", { boardId: board.id, mediaUploadId: reservation.body.uploadId, title: "Direct pin" });
      assert.equal(directPin.status, 200, JSON.stringify(directPin.body));
      assert.equal(directPin.body.hasMedia, true);
      assert.match(directPin.body.mediaUrl, /^https?:\/\//, "pin DTO carries a presigned GET url");
      const direct = await fetch(directPin.body.mediaUrl);
      assert.equal(direct.status, 200, `presigned GET: ${direct.status}`);
      assert.equal(Buffer.from(await direct.arrayBuffer()).toString(), uploadBytes.toString(), "presigned GET returns exactly what was PUT");

      // The reused upload is refused, and the listing is decorated with URLs too.
      assert.equal((await gateway(apiKey.body.key, "/pins", { boardId: board.id, mediaUploadId: reservation.body.uploadId })).status, 400);
      const listed = await gateway(apiKey.body.key, `/pins?boardId=${encodeURIComponent(board.id)}`);
      const listedDirect = (listed.body as any[]).find((p) => p.id === directPin.body.id);
      assert.ok(listedDirect.mediaUrl, "pins.list carries mediaUrl for media pins");
      assert.equal(listedDirect.imageUrl, null);
      const plain = (listed.body as any[]).find((p) => p.id === pin.id);
      assert.equal(plain.mediaUrl, null, "pins without media have null url fields");
      assert.equal(plain.faviconUrl, null);

      // --- external extension transport: real gateway + API keys --------------------------------
      let feedResponse = await gateway(apiKey.body.key, "/sync/changes?since=0");
      assert.equal(feedResponse.status, 200, JSON.stringify(feedResponse.body));
      assert.equal(feedResponse.body.full, true);
      assert.ok(Array.isArray(feedResponse.body.folders));
      assert.equal((await gateway(apiKey.body.key, "/sync/changes?since=not-a-number")).status, 400, JSON.stringify((await gateway(apiKey.body.key, "/sync/changes?since=not-a-number")).body));
      const gatewayId = "sync-http-00000000000000001";
      const pushed = await gateway(apiKey.body.key, "/sync/push", { ops: [{ op: "createBookmark", id: gatewayId, url: "https://gateway.example/path", folderId: null, title: "HTTP bookmark" }] });
      assert.deepEqual(pushed.body, { errors: [] });
      assert.deepEqual((await gateway(apiKey.body.key, "/sync/push", { ops: [{ op: "createBookmark", id: gatewayId, url: "https://gateway.example/path", folderId: null, title: "HTTP bookmark" }] })).body, { errors: [] });
      const httpBookmarks = await gateway(apiKey.body.key, "/bookmarks");
      assert.equal(httpBookmarks.body.filter((item: any) => item.id === gatewayId).length, 1);
      const saved = await gateway(apiKey.body.key, "/bookmarks", { url: "example.invalid/quick-save", title: "Quick save" });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      assert.equal(saved.body.url, "https://example.invalid/quick-save", "metadata redirect must not rewrite a browser bookmark URL");
      const httpBoards = await gateway(apiKey.body.key, "/boards");
      assert.equal(httpBoards.body[0].id, board.id);
      const httpSettings = await gateway(apiKey.body.key, "/settings");
      assert.equal(httpSettings.body.defaultBoardId, board.id);
      const httpPin = await gateway(apiKey.body.key, "/pins", { url: "example.invalid/pin", boardId: board.id, title: "HTTP pin" });
      assert.equal(httpPin.body.boardId, board.id);
      assert.ok((await gateway(apiKey.body.key, "/bookmark-folders")).body.some((item: any) => item.systemKind === "deleted"));
      await gateway(apiKey.body.key, "/sync/push", { ops: [{ op: "deleteBookmark", id: gatewayId }] });
      assert.equal((await gateway(apiKey.body.key, "/sync/deleted/restore", { bookmarkIds: [gatewayId] })).body.restored, 1);
      await gateway(apiKey.body.key, "/sync/push", { ops: [{ op: "deleteBookmark", id: gatewayId }] });
      assert.equal((await gateway(apiKey.body.key, "/sync/deleted/purge", { bookmarkIds: [gatewayId] })).body.purged, 1);

      const wrongPlugin = await request(`/api/workspaces/${workspaceId}/api-keys`, { token, body: { name: "Other plugin only", pluginIds: ["not-inkeep"] } });
      assert.equal(wrongPlugin.status, 422, "unknown plugins are refused when a key is created");
      const allPlugins = await request(`/api/workspaces/${workspaceId}/api-keys`, { token, body: { name: "Unrestricted test key" } });
      assert.equal(allPlugins.status, 200);
      const missingRoute = await gateway(allPlugins.body.key, "/boards.delete", { id: board.id });
      assert.equal(missingRoute.status, 404, "the extension surface must not expose generic RPCs");
      const foreign = await request("/api/workspaces", { token, body: { name: "Foreign workspace" } });
      assert.equal(foreign.status, 201, JSON.stringify(foreign.body));
      const foreignWorkspace = foreign.body.workspace.workspace_id as string;
      assert.notEqual(foreignWorkspace, workspaceId);
      const foreignKey = await request(`/api/workspaces/${foreignWorkspace}/api-keys`, { token, body: { name: "Foreign workspace key", pluginIds: [pluginId] } });
      const foreignFeed = await gateway(foreignKey.body.key, "/sync/changes?since=0");
      assert.equal(foreignFeed.status, 200);
      assert.ok(!foreignFeed.body.bookmarks.some((item: any) => item.id === gatewayId), "API keys must not cross workspace boundaries");
      assert.equal((await gateway(apiKey.body.key.replace(/.$/, "x"), "/sync/changes?since=0")).status, 401);
      const revoked = await request(`/api/workspaces/${workspaceId}/api-keys/${apiKey.body.record.id}`, { token, method: "DELETE" });
      assert.equal(revoked.status, 200);
      assert.equal((await gateway(apiKey.body.key, "/sync/changes?since=0")).status, 401, "revoking one browser key stops that browser");
      assert.equal((await gateway(allPlugins.body.key, "/sync/changes?since=0")).status, 200, "other browser keys remain usable");
      await invoke("sync.push", { ops: [{ op: "deleteBookmark", id: bookmark2.id }] });
      const emptied = await invoke("sync.purge", {});
      assert.ok(emptied.purged >= 1);
      assert.ok(!(await invoke("bookmarks.list")).some((item: any) => item.id === bookmark2.id), "empty Deleted purges bookmarks, not only folders");
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await cleanupTestWorkDir(workDir);
    }
  });
});

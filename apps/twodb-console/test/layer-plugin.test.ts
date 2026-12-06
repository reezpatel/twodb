import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import WebSocket from "ws";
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

/**
 * Browser board socket through the console's authenticated WS proxy. The console authenticates the
 * session (Authorization header on the upgrade) and forwards a signed invocation.
 */
function openBoardSocket(port: number, pluginId: string, boardId: string, workspaceId: string, spaceId: string, token: string) {
  const ws = new WebSocket(
    `ws://localhost:${port}/api/plugin-ws/${pluginId}/boards/${boardId}/ws?workspaceId=${encodeURIComponent(workspaceId)}&spaceIds=${encodeURIComponent(spaceId)}`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  const inbox: any[] = [];
  const waiters: ((m: any) => boolean)[] = [];
  let closeInfo: { code: number; reason: string } | null = null;
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    inbox.push(msg);
    for (const waiter of [...waiters]) if (waiter(msg)) waiters.splice(waiters.indexOf(waiter), 1);
  });
  ws.on("close", (code, reason) => {
    closeInfo = { code, reason: String(reason) };
    for (const waiter of [...waiters]) waiter({ t: "__closed__" });
  });
  const next = (predicate: (m: any) => boolean, timeoutMs = 10_000) =>
    new Promise<any>((resolve, reject) => {
      const hit = inbox.find(predicate);
      if (hit) return resolve(hit);
      const timer = setTimeout(
        () => reject(new Error(`timed out waiting for frame; have ${inbox.map((m) => m.t).join(",")}; closed=${JSON.stringify(closeInfo)}`)),
        timeoutMs,
      );
      waiters.push((m) => {
        if (m.t === "__closed__") {
          clearTimeout(timer);
          reject(new Error(`socket closed ${JSON.stringify(closeInfo)} before the frame arrived`));
          return true;
        }
        if (!predicate(m)) return false;
        clearTimeout(timer);
        resolve(m);
        return true;
      });
    });
  /** Opens, sends `hello`, and resolves with the snapshot (single hello, no race). */
  const ready = () =>
    new Promise<any>((resolve, reject) => {
      ws.once("error", reject);
      ws.once("open", () => ws.send(JSON.stringify({ t: "hello", clientId: `c-${crypto.randomUUID().slice(0, 6)}` })));
      next((m) => m.t === "snapshot").then(resolve, reject);
    });
  return { ws, inbox, next, ready };
}

describe("Layer (Paintress) Effect plugin", { skip: !enabled }, () => {
  it(
    "runs the board lifecycle: agent builds arrive live over the socket, undo reverts, docs patch, REST path params",
    { timeout: 180_000 },
    async () => {
      const root = path.resolve(import.meta.dirname, "../../..");
      const workDir = await fs.mkdtemp("/tmp/twodb-layer-test-");
      // Stage under a unique id: installing the real `layer` id would rotate the live plugin's PostgreSQL password.
      const staged = await stagePluginForTest(root, workDir, "plugins/layer", "Layer (integration)");
      const pluginId = staged.pluginId;
      const port = await freePort();
      let child: ChildProcess | undefined;
      let logs = "";
      const sockets = new Set<WebSocket>();
      try {
        child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
          cwd: path.join(root, "apps/twodb-console"),
          env: {
            ...process.env,
            WORK_DIR: workDir,
            AUTH_SECRET: `layer-test-${crypto.randomUUID()}`,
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
            S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
            S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "twodb",
            S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret",
          },
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        });
        child.stdout?.on("data", (chunk) => (logs += chunk));
        child.stderr?.on("data", (chunk) => (logs += chunk));
        const request = async (pathname: string, options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
          const response = await fetch(`http://localhost:${port}${pathname}`, {
            method: options.method ?? (options.body === undefined ? "GET" : "POST"),
            headers: {
              ...(options.body === undefined ? {} : { "content-type": "application/json" }),
              ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
              ...(options.headers ?? {}),
            },
            body: options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body),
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
        // Same envelope the console UI sends: `allSpaces: false` = "only these spaces".
        const raw = (method: string, payload: unknown = {}, spaces: string[] = [spaceId]) =>
          request(`/api/plugins/${pluginId}/${method}`, {
            token,
            body: { workspaceId, spaceIds: spaces, allSpaces: spaces.length === 0, payload },
          });
        const invoke = async (method: string, payload: unknown = {}, spaces?: string[]) => {
          const response = await raw(method, payload, spaces);
          assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
          assert.ok(response.body && typeof response.body === "object" && "value" in response.body, `${method}: unexpected envelope`);
          return response.body.value;
        };

        // --- empty state + catalog/icons (no board yet) ------------------------------------------------
        assert.deepEqual(await invoke("boards.list"), { boards: [], groups: [] });
        const catalog = await invoke("catalog.get");
        assert.ok(catalog.shapes.some((s: any) => s.id === "cylinder"), "catalog lists shapes");
        assert.ok(catalog.groupStyles.some((g: any) => g.id === "aws-vpc"), "catalog lists AWS group styles");
        assert.equal((await invoke("icons.search", { q: "aws lambda" })).icons[0].id, "logos:aws-lambda");

        // --- create a diagram board: a new group "System" is created in the caller's space -----------------
        const board = await invoke("boards.create", { name: "Checkout", kind: "diagram", groupName: "System", spaceId });
        assert.equal(board.kind, "diagram");
        const groups = (await invoke("groups.list")).groups;
        assert.equal(groups.length, 1);
        assert.equal(groups[0].name, "System");
        assert.equal(groups[0].spaceId, spaceId);
        assert.equal(board.groupId, groups[0].id);
        // creating again with the same groupName reuses the group
        const docBoard = await invoke("boards.create", { name: "Notes", kind: "doc", groupName: "System" });
        assert.equal(docBoard.groupId, groups[0].id);
        assert.equal((await invoke("boards.list")).boards.length, 2);

        // --- the human opens the board: snapshot over the live socket ---------------------------------
        const human = openBoardSocket(port, pluginId, board.id, workspaceId, spaceId, token);
        sockets.add(human.ws);
        const snapshot = await human.ready();
        assert.equal(snapshot.board.id, board.id);
        assert.deepEqual(snapshot.items, []);

        // --- an agent builds a diagram over RPC → it arrives live, with an inverse for undo ----------------
        const built = await invoke("build.diagram", {
          id: board.id,
          label: "AI: checkout architecture",
          groups: [{ key: "vpc", title: "VPC", style: "aws-vpc" }],
          nodes: [
            { key: "web", label: "Web", icon: "logos:react" },
            { key: "api", label: "API", icon: "logos:aws-lambda", parent: "vpc" },
            { key: "db", label: "DB", icon: "logos:aws-aurora", shape: "cylinder", parent: "vpc" },
          ],
          edges: [
            { from: "web", to: "api", label: "HTTPS", step: 1 },
            { from: "api", to: "db", label: "SQL", step: 2 },
          ],
        });
        assert.equal(built.created, 6, "3 nodes + 1 group + 2 edges");
        assert.deepEqual(built.warnings, []);
        const live = await human.next((m) => m.t === "events");
        const ev = live.events.find((e: any) => e.batchId === built.batchId);
        assert.ok(ev, "the agent's batch is streamed to the human's socket");
        assert.match(ev.actor, /^user:/, "RPC calls from the console carry the signed-in user as actor");
        assert.equal(ev.label, "AI: checkout architecture");
        assert.equal(ev.inverse.length, 6, "the event carries one inverse op per created item");
        const apiItem = built.items.find((i: any) => i.key === "api");
        assert.ok(apiItem.width > 0 && apiItem.height > 0, "the server computed sizes");
        assert.ok(apiItem.x !== 0 || apiItem.y !== 0 || built.items.find((i: any) => i.key === "db")!.y !== apiItem.y, "layout positions differ");

        // --- reconcile by key: re-running merges (no new creates) and leaves pinned items alone --------------
        await invoke("ops.apply", { id: board.id, ops: [{ op: "update", id: apiItem.id, patch: { pinned: true } }], label: "Human pinned API" });
        const again = await invoke("build.diagram", {
          id: board.id,
          label: "AI: checkout architecture",
          groups: [{ key: "vpc", title: "VPC", style: "aws-vpc" }],
          nodes: [
            { key: "web", label: "Web", icon: "logos:react" },
            { key: "api", label: "API", icon: "logos:aws-lambda", parent: "vpc" },
            { key: "db", label: "DB", icon: "logos:aws-aurora", shape: "cylinder", parent: "vpc" },
          ],
          edges: [
            { from: "web", to: "api", label: "HTTPS", step: 1 },
            { from: "api", to: "db", label: "SQL", step: 2 },
          ],
        });
        assert.equal(again.created, 0, "merge re-uses items by key");
        assert.ok(!again.items.some((i: any) => i.id === apiItem.id && i.pinned === true && "x" in (again.inverse.find((o: any) => o.op === "update" && o.id === apiItem.id)?.patch ?? {})), "pinned item keeps its position");

        // --- the human edits over the socket and gets an ack; an op that cannot apply is reported, not fatal ---
        human.ws.send(JSON.stringify({ t: "ops", opId: "op-1", label: "Human: sticky", ops: [{ op: "create", item: { type: "sticky", x: 50, y: 50, data: { text: "hello" } } }] }));
        const ack = await human.next((m) => m.t === "ack" && m.opId === "op-1");
        assert.equal(ack.result.upserts.length, 1);
        assert.equal(ack.result.upserts[0].type, "sticky");
        human.ws.send(JSON.stringify({ t: "ops", opId: "op-2", ops: [{ op: "update", id: "does-not-exist", patch: { x: 1 } }] }));
        const ack2 = await human.next((m) => m.t === "ack" && m.opId === "op-2");
        assert.match(ack2.result.skipped[0], /not found/);
        const pong = human.next((m) => m.t === "pong");
        human.ws.send(JSON.stringify({ t: "ping" }));
        await pong;
        // invalid frames are rejected with a typed error, the socket stays up
        human.ws.send(JSON.stringify({ t: "ops", opId: "op-3", ops: [{ op: "nope" }] }));
        const err = await human.next((m) => m.t === "error");
        assert.equal(err.opId, "op-3");

        // --- events + undo: revert the agent's diagram (itself a new, undoable batch) -----------------------
        const events = (await invoke("events.list", { id: board.id, since: 0 })).events;
        assert.ok(events.length >= 3);
        const described = await invoke("board.describe", { id: board.id });
        assert.match(described.text, /Diagram board "Checkout"/);
        assert.match(described.text, /web --HTTPS \(1\)--> api\s+\[flow\]/, "describe writes connections as a --label--> b");
        const undone = await invoke("events.undo", { id: board.id, seq: ev.seq });
        assert.equal(undone.deletes.length, 6, "undo deletes exactly what the agent's batch created");
        assert.equal(undone.inverse.length, 6, "the undo is itself undoable");
        const after = await invoke("boards.get", { id: board.id });
        assert.deepEqual(
          after.items.map((i: any) => i.key).filter(Boolean),
          [],
          "the diagram is gone; the human's un-keyed sticky stays",
        );
        assert.equal(after.items.length, 1);
        const missing = await raw("events.undo", { id: board.id, seq: 999_999 });
        assert.equal(missing.status, 404, JSON.stringify(missing.body));
        assert.equal(missing.body.error, "event_not_found");

        // --- delete cascades: children and attached edges go with their parent ---------------------------
        const erd = await invoke("build.erd", {
          id: board.id,
          entities: [
            { key: "users", columns: [{ name: "id", type: "uuid", pk: true }] },
            { key: "orders", columns: [{ name: "id", type: "uuid", pk: true }, { name: "user_id", type: "uuid", fk: "users.id" }] },
          ],
        });
        assert.equal(erd.created, 3, "2 entities + the fk relation");
        const users = erd.items.find((i: any) => i.key === "users");
        const removed = await invoke("items.delete", { id: board.id, itemId: users.id });
        assert.equal(removed.deletes.length, 2, "deleting users also deletes the relation edge");
        const relations = (await invoke("items.list", { id: board.id, type: "edge" })).items;
        assert.equal(relations.length, 0);

        // --- doc boards: put, patch ops, optimistic concurrency ---------------------------------------------
        const doc0 = await invoke("doc.get", { id: docBoard.id });
        assert.match(doc0.markdown, /^# Notes/);
        const put = await invoke("doc.put", { id: docBoard.id, markdown: "# Notes\n\n## Roadmap\n\nlater\n", ifVersion: doc0.version });
        assert.equal(put.version, doc0.version + 1);
        const patched = await invoke("doc.patch", {
          id: docBoard.id,
          ops: [
            { op: "replace_section", heading: "Roadmap", markdown: "now" },
            { op: "append", markdown: "## Done\n\neverything" },
          ],
        });
        assert.equal(patched.version, put.version + 1);
        assert.match(patched.markdown, /## Roadmap\n\nnow/);
        assert.match(patched.markdown, /## Done\n\neverything/);
        const stale = await raw("doc.put", { id: docBoard.id, markdown: "stale", ifVersion: doc0.version });
        assert.equal(stale.status, 409, "stale writes are rejected");
        assert.equal(stale.body.error, "version_conflict");
        const wrongKind = await raw("doc.put", { id: board.id, markdown: "x" });
        assert.equal(wrongKind.status, 400);
        // agents' doc edits stream to a doc board socket too
        const docSocket = openBoardSocket(port, pluginId, docBoard.id, workspaceId, spaceId, token);
        sockets.add(docSocket.ws);
        const docSnap = await docSocket.ready();
        assert.equal(docSnap.doc.version, patched.version);
        await invoke("doc.put", { id: docBoard.id, markdown: "# Notes\n\nfrom an agent\n" });
        const docLive = await docSocket.next((m) => m.t === "events");
        assert.equal(docLive.events.at(-1).doc.markdown, "# Notes\n\nfrom an agent\n");

        // --- scoping: boards are workspace-private ----------------------------------------------------------
        assert.equal((await raw("boards.get", { id: "no-such-board" })).status, 404);
        assert.equal((await raw("boards.get", { id: "no-such-board" })).body.error, "board_not_found");
        assert.equal((await raw("boards.create", { name: "" })).status, 400);
        assert.equal((await raw("build.diagram", { id: board.id, nodes: [] })).status, 400, "an empty diagram is rejected");

        // --- REST through the gateway: path params, query strings, multipart upload, asset/icon streams -------
        const apiKey = await request(`/api/workspaces/${workspaceId}/api-keys`, {
          token,
          body: { name: "Layer REST integration", spaceIds: [spaceId], pluginIds: [pluginId] },
        });
        assert.equal(apiKey.status, 200, JSON.stringify(apiKey.body));
        const key = apiKey.body.key as string;
        const rest = async (p: string, init: { method?: string; body?: unknown } = {}) => {
          const isForm = typeof init.body === "object" && init.body instanceof FormData;
          const response = await fetch(`http://localhost:${port}/apps/${pluginId}${p}`, {
            method: init.method ?? "GET",
            headers: { authorization: `Bearer ${key}`, ...(init.body !== undefined && !isForm ? { "content-type": "application/json" } : {}) },
            body: init.body === undefined ? undefined : isForm ? (init.body as FormData) : JSON.stringify(init.body),
          });
          const text = await response.text();
          let body: any = text;
          try {
            body = JSON.parse(text);
          } catch {
            /* not json */
          }
          return { status: response.status, body, headers: response.headers };
        };
        const listed = await rest("/boards?spaceId=" + encodeURIComponent(spaceId));
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        assert.equal(listed.body.boards.length, 2);
        const one = await rest(`/boards/${board.id}`);
        assert.equal(one.body.board.id, board.id, "wildcard path param → id");
        const viaRpc = await invoke("boards.get", { id: board.id });
        assert.deepEqual(one.body, viaRpc, "REST and RPC return the same board document");
        const icon = await rest("/icons/logos/aws-lambda");
        assert.equal(icon.status, 200);
        assert.match(icon.headers.get("content-type") ?? "", /image\/svg\+xml/);
        assert.match(icon.body, /<svg/);
        assert.equal((await rest("/icons/nope/nothing")).status, 404);
        const search = await rest("/icons/search?q=bigquery&set=gcp");
        assert.equal(search.body.icons[0].id, "gcp:bigquery");

        // upload a PNG (multipart) → image item → asset stream served back
        const form = new FormData();
        const png = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
          "base64",
        );
        form.append("file", new Blob([png], { type: "image/png" }), "dot.png");
        const uploaded = await rest(`/boards/${board.id}/assets`, { method: "POST", body: form });
        assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
        assert.equal(uploaded.body.contentType, "image/png");
        assert.equal(uploaded.body.size, png.length);
        const withImage = await invoke("items.create", {
          id: board.id,
          items: [{ type: "image", x: 10, y: 10, width: 24, height: 24, data: { assetId: uploaded.body.id, alt: "dot" } }],
        });
        assert.equal(withImage.upserts[0].type, "image");
        const asset = await rest(`/assets/${uploaded.body.id}`);
        assert.equal(asset.status, 200);
        assert.equal(asset.headers.get("content-type"), "image/png");
        assert.equal((await rest("/assets/nope")).status, 404);
        const badType = new FormData();
        badType.append("file", new Blob(["hello"], { type: "text/plain" }), "x.txt");
        assert.equal((await rest(`/boards/${board.id}/assets`, { method: "POST", body: badType })).status, 415);
        assert.equal((await rest(`/boards/${docBoard.id}/assets`, { method: "POST", body: form })).status, 400, "doc boards take no images");

        // the REST surface is API-key-only: no key → 401 at the gateway, before any plugin code runs
        const anonymous = await fetch(`http://localhost:${port}/apps/${pluginId}/boards`);
        assert.equal(anonymous.status, 401);
        const badKey = await fetch(`http://localhost:${port}/apps/${pluginId}/boards`, { headers: { authorization: "Bearer twodb_sk_not_a_key" } });
        assert.equal(badKey.status, 401);
        // REST calls carry the `automation` actor (the key), not the user who made the key
        const viaRest = await rest(`/boards/${board.id}/items`, { method: "POST", body: { items: [{ type: "text", x: 0, y: 0, data: { text: "from rest" } }], label: "REST agent" } });
        assert.equal(viaRest.status, 200, JSON.stringify(viaRest.body));
        const restEvent = (await invoke("events.list", { id: board.id })).events.find((e: any) => e.batchId === viaRest.body.batchId);
        assert.match(restEvent.actor, /^agent:/, "REST writes are recorded as an automation actor");
        // That REST write did NOT call hub.flush() itself: the human's socket only hears it through
        // Postgres LISTEN/NOTIFY on paintress_board (the multi-process fan-out path).
        const restLive = await human.next((m) => m.t === "events" && m.events.some((e: any) => e.batchId === viaRest.body.batchId), 15_000);
        assert.match(restLive.events[0].actor, /^agent:/);

        // --- board meta + soft delete -----------------------------------------------------------------------
        const renamed = await invoke("boards.update", { id: board.id, name: "Checkout v2", description: "renamed" });
        assert.equal(renamed.name, "Checkout v2");
        assert.equal((await invoke("boards.delete", { id: board.id })).ok, true);
        assert.equal((await raw("boards.get", { id: board.id })).status, 404);
        assert.equal((await invoke("boards.list")).boards.length, 1);
      } finally {
        for (const socket of sockets) socket.terminate();
        if (child && child.exitCode === null) {
          try {
            process.kill(-child.pid!, "SIGTERM");
          } catch {
            child.kill("SIGTERM");
          }
          await delay(500);
        }
        await cleanupTestWorkDir(workDir);
      }
    },
  );
});


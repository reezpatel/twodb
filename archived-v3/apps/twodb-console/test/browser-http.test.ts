import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { AuthHeaders } from "@twodb/plugin-protocol";
import { registerBrowserHttp } from "../src/gateway/browser-http.js";
import { InvocationSigner } from "../src/security/invocation.js";

/** A chainable stub of the Kysely calls requireUser/validateMembership make. */
function fakeDb() {
  const rows: Record<string, unknown[]> = {
    console_user: [{ id: "u1" }],
    workspace_member: [{ user_id: "u1", workspace_id: "ws1", role: "owner" }],
    space: [{ id: "s1" }],
  };
  return {
    selectFrom(table: string) {
      const chain: any = {
        selectAll: () => chain,
        select: () => chain,
        where: () => chain,
        execute: async () => rows[table] ?? [],
        executeTakeFirst: async () => (rows[table] ?? [])[0],
      };
      return chain;
    },
  } as any;
}

describe("browser HTTP route /api/plugin-http", () => {
  let dir: string;
  let plugin: http.Server;
  let app: FastifyInstance;
  let seen: http.IncomingMessage[] = [];
  let bodies: string[] = [];
  const manifest = { trust: "internal", protocol: { browserHttpPaths: ["/sessions/*/editor/*"] } };
  const other = { trust: "internal", protocol: {} };

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bh-"));
    const socketPath = path.join(dir, "p.sock");
    plugin = http.createServer((req, res) => {
      seen.push(req);
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        bodies.push(Buffer.concat(chunks).toString());
        res.setHeader("set-cookie", "leak=1");
        res.writeHead(200, { "content-type": "text/plain" });
        res.write("part1;");
        setTimeout(() => res.end("part2"), 20);
      });
    });
    await new Promise<void>((r) => plugin.listen(socketPath, r));
    const running = { socketPath, token: "tok", manifest };
    const processes = { get: (id: string) => (id === "decode" ? running : id === "plain" ? { ...running, manifest: other } : undefined) } as any;
    const auth = {
      api: { getSession: async ({ headers }: { headers: Headers }) => (headers.get("cookie")?.includes("session=ok") ? { user: { id: "u1" } } : null) },
    } as any;
    const db = fakeDb();
    app = Fastify();
    await registerBrowserHttp(app, { db, auth, signer: new InvocationSigner(db, "test-secret"), processes });
    await app.ready();
  });
  after(async () => {
    await app.close();
    await new Promise((r) => plugin.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const get = (url: string, headers: Record<string, string> = {}, method = "GET", payload?: string) =>
    app.inject({ method: method as any, url, headers: { cookie: "session=ok", ...headers }, payload });

  it("requires the session cookie", async () => {
    const res = await get("/api/plugin-http/decode/ws1/sessions/a/editor/", { cookie: "" });
    assert.equal(res.statusCode, 401);
  });

  it("rejects non-members, undeclared plugins/paths and traversal", async () => {
    assert.equal((await get("/api/plugin-http/decode/other-ws/sessions/a/editor/")).statusCode, 403);
    assert.equal((await get("/api/plugin-http/plain/ws1/sessions/a/editor/")).statusCode, 404);
    assert.equal((await get("/api/plugin-http/decode/ws1/rpc/anything")).statusCode, 404);
    assert.ok([400, 404].includes((await get("/api/plugin-http/decode/ws1/sessions/a/editor/%2e%2e/secret")).statusCode));
    assert.equal((await get("/api/plugin-http/nope/ws1/sessions/a/editor/")).statusCode, 404);
    assert.equal(seen.length, 0);
  });

  it("streams to the plugin with a signed invocation and without credentials", async () => {
    const res = await get("/api/plugin-http/decode/ws1/sessions/a/editor/static/x.js?spaceIds=s1&folder=%2Fw", { authorization: "Bearer x", "x-api-key": "k" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, "part1;part2");
    assert.equal(res.headers["set-cookie"], undefined);
    const req = seen.at(-1)!;
    assert.equal(req.url, "/http/sessions/a/editor/static/x.js?spaceIds=s1&folder=%2Fw");
    assert.equal(req.headers[AuthHeaders.token], "tok");
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers["x-api-key"], undefined);
    const invocation = JSON.parse(Buffer.from(String(req.headers[AuthHeaders.invocation]), "base64url").toString());
    assert.equal(invocation.actor.workspaceId, "ws1");
    assert.equal(invocation.actor.userId, "u1");
    assert.equal(invocation.targetPluginId, "decode");
  });

  it("does not let the client forge plugin auth headers; refuses cross-site writes", async () => {
    await get("/api/plugin-http/decode/ws1/sessions/a/editor/", { [AuthHeaders.token]: "evil", [AuthHeaders.invocation]: "evil" });
    const req = seen.at(-1)!;
    assert.equal(req.headers[AuthHeaders.token], "tok");
    assert.notEqual(req.headers[AuthHeaders.invocation], "evil");
    assert.equal((await get("/api/plugin-http/decode/ws1/sessions/a/editor/f", { "sec-fetch-site": "cross-site" }, "POST", "x")).statusCode, 403);
    assert.equal((await get("/api/plugin-http/decode/ws1/sessions/a/editor/f", { "sec-fetch-site": "same-origin" }, "POST", "hello")).statusCode, 200);
    assert.equal(bodies.at(-1), "hello");
  });
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import Fastify from "fastify";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import type { ConsoleDatabase, ConsoleDb } from "../src/db/schema.js";
import { registerPublicHost } from "../src/gateway/public-http.js";
import type { PluginProcesses } from "../src/runtime/processes.js";

const SITE_URL = "https://twodb.example.com";

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-public-http-`);
  const db = createSqliteDb<ConsoleDb>({ file: `${dir}/console.sqlite` });
  await migrate(db);

  // A stand-in for the catch-all plugin: it answers on its private socket and echoes what it was handed.
  const socketPath = path.join(dir, "plugin.sock");
  await fs.rm(socketPath, { force: true });
  const received: { url?: string; host?: string; token?: string; method?: string }[] = [];
  const pluginServer = http.createServer((req, res) => {
    received.push({
      url: req.url,
      host: req.headers["x-twodb-public-host"] as string,
      token: req.headers["x-twodb-plugin-token"] as string,
      method: req.method,
    });
    res.writeHead(200, { "content-type": "text/html", "x-publish-version": "3", "cache-control": "public, max-age=60" }).end("<h1>site</h1>");
  });
  await new Promise<void>((resolve) => pluginServer.listen(socketPath, resolve));

  const processes = {
    get: (id: string) => (id === "publish" ? { socketPath, token: "plugin-token", generation: 1, manifest: {} } : null),
  } as unknown as PluginProcesses;

  const app = Fastify({ logger: false });
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/api/session", async () => ({ user: "console" }));
  registerPublicHost(app, { db: db as ConsoleDatabase, processes, siteUrl: SITE_URL });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  t.after(async () => {
    await app.close();
    await new Promise<void>((resolve) => pluginServer.close(() => resolve()));
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const call = (host: string, url = "/pricing?ref=1", method = "GET") =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port, path: url, method, headers: { host } }, (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString() }));
      });
      request.once("error", reject);
      request.end();
    });

  const claim = (id: string) =>
    db
      .insertInto("installed_plugin")
      .values({
        id,
        installation_id: id,
        name: id,
        version: "1.0.0",
        source: `test:${id}`,
        artifact_digest: "test",
        trust: "internal",
        manifest_json: "{}",
        permissions_json: "{}",
        status: "active",
        desired_state: "running",
        desired_version: "1.0.0",
        previous_version: null,
        active_generation: 1,
        pg_role: null,
        pg_schema: null,
        pg_connection_string: null,
        data_key: null,
        created_at: "now",
        updated_at: "now",
        artifact_root: null,
        signature_key_id: null,
        provenance_json: null,
        restart_count: 0,
        last_exit_code: null,
        last_exit_signal: null,
        last_started_at: null,
        public_host: 1,
      })
      .execute();

  return { call, claim, received };
}

describe("public front door", () => {
  it("serves the console on SITE_URL", async (t) => {
    const { call } = await fixture(t);
    const health = await call("twodb.example.com", "/healthz");
    assert.equal(health.status, 200);
    assert.match(health.body, /"ok":true/);
    // Even a path a published site could own stays with the console on its own host.
    assert.equal((await call("twodb.example.com", "/api/session")).status, 200);
  });

  it("hands every other host to the claiming plugin, unauthenticated and with the real host", async (t) => {
    const { call, claim, received } = await fixture(t);
    await claim("publish");
    const response = await call("landing.acme.com", "/pricing?ref=1");
    assert.equal(response.status, 200);
    assert.equal(response.body, "<h1>site</h1>");
    // Site headers (including its own cache policy) reach the visitor.
    assert.equal(response.headers["x-publish-version"], "3");
    assert.equal(received.at(-1)?.url, "/public/pricing?ref=1");
    assert.equal(received.at(-1)?.host, "landing.acme.com");
    assert.equal(received.at(-1)?.token, "plugin-token");
  });

  it("answers a plain 404 page when nobody holds the claim", async (t) => {
    const { call } = await fixture(t);
    const response = await call("landing.acme.com", "/");
    assert.equal(response.status, 404);
    assert.match(response.body, /Nothing here yet/);
    assert.equal(response.headers["content-type"], "text/html; charset=utf-8");
  });

  it("keeps localhost, IPs, bare service names and the runner path on the console", async (t) => {
    const { call, claim } = await fixture(t);
    await claim("publish");
    assert.equal((await call("localhost", "/healthz")).status, 200);
    assert.equal((await call("127.0.0.1", "/healthz")).status, 200);
    assert.equal((await call("twodb-control", "/healthz")).status, 200);
    assert.equal((await call("slayer.lan.nb", "/apps/dispatch/api/runner-ws")).status, 404, "reaches the console, which has no such route here");
  });

  it("says the site is unavailable when the holder is not running", async (t) => {
    const { call, claim } = await fixture(t);
    await claim("other-plugin");
    const response = await call("landing.acme.com", "/");
    assert.equal(response.status, 503);
    assert.equal(response.headers["retry-after"], "30");
  });

  it("forwards the request method to the plugin, which owns that decision", async (t) => {
    const { call, claim, received } = await fixture(t);
    await claim("publish");
    // The console forwards the method as-is; the plugin decides what it serves.
    await call("landing.acme.com", "/form", "POST");
    assert.equal(received.at(-1)?.method, "POST");
  });
});

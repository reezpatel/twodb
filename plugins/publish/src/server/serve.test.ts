import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as http from "node:http";
import { Effect } from "effect";
import { BlobStore } from "./blobs.js";
import { createPublicHandler, type PublicContext } from "./serve.js";
import type { LiveSite, SiteResolver } from "./resolver.js";
import type { SiteStorage } from "./storage.js";
import type { PluginInvocation } from "@twodb/plugin-protocol";

const html = Buffer.from("<h1>home</h1>");
const css = Buffer.from("body{color:red}");

const liveSite: LiveSite = {
  siteId: "s1",
  workspaceId: "w1",
  versionId: "v1",
  versionNumber: 4,
  config: { cleanUrls: true, headers: [{ source: "/**/*.css", headers: [{ key: "X-Rule", value: "yes" }] }] },
  files: new Map([
    ["index.html", { path: "index.html", sha256: "a".repeat(64), size: html.length, contentType: "text/html; charset=utf-8" }],
    ["style.css", { path: "style.css", sha256: "b".repeat(64), size: css.length, contentType: "text/css" }],
  ]),
};

/** Real HTTP server around the public handler: headers, status and streamed bodies are exactly what a visitor gets. */
async function fixture(t: { after: (fn: () => Promise<void>) => void }, site: LiveSite | null) {
  const dir = await fs.mkdtemp(`${os.tmpdir()}/twodb-publish-serve-`);
  const blobs = new BlobStore(dir, 8);
  const store = new Map<string, Uint8Array>([
    [`sites/s1/${"a".repeat(64)}`, new Uint8Array(html)],
    [`sites/s1/${"b".repeat(64)}`, new Uint8Array(css)],
  ]);
  const storage: SiteStorage = {
    get: async (key) => {
      const value = store.get(key);
      if (!value) throw new Error("missing blob");
      return value;
    },
    put: async () => undefined,
    delete: async () => undefined,
  };
  const resolver = { forHost: () => Effect.succeed(site) } as unknown as SiteResolver;
  // Storage is bound here rather than through the host socket: this test has no console.
  const handler = createPublicHandler({ resolver, blobs, storageFor: () => storage });

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://site");
    const context: PublicContext = {
      host: "landing.example.com",
      proto: "https",
      path: url.pathname,
      query: url.searchParams,
      invocationFor: () => ({}) as never,
      run: <A>(effect: Effect.Effect<A, any, any>) => Effect.runPromise(effect as Effect.Effect<A, never, never>),
      runWith: <A>(invocation: PluginInvocation, effect: Effect.Effect<A, any, any>) =>
        Effect.runPromise(effect as Effect.Effect<A, never, never>) as Promise<A>,
    };
    void handler(request, response, context).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  const call = (pathname: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port, path: pathname, method: init.method ?? "GET", headers: init.headers }, (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString() }));
      });
      request.once("error", reject);
      request.end();
    });

  return { call };
}

test("serves the active version's file with its own cache policy", async (t) => {
  const { call } = await fixture(t, liveSite);
  const response = await call("/");
  assert.equal(response.status, 200);
  assert.equal(response.body, "<h1>home</h1>");
  assert.equal(response.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(response.headers["x-publish-version"], "4");
  assert.match(String(response.headers["cache-control"]), /must-revalidate/);
});

test("applies per-path header rules and the asset cache policy", async (t) => {
  const { call } = await fixture(t, liveSite);
  const response = await call("/style.css");
  assert.equal(response.status, 200);
  assert.equal(response.body, "body{color:red}");
  assert.equal(response.headers["x-rule"], "yes");
  assert.equal(response.headers["cache-control"], "public, max-age=3600");
});

test("clean URLs resolve a bare path to the .html file", async (t) => {
  const site: LiveSite = {
    ...liveSite,
    files: new Map([["about.html", { path: "about.html", sha256: "a".repeat(64), size: html.length, contentType: "text/html" }]]),
  };
  const { call } = await fixture(t, site);
  const response = await call("/about");
  assert.equal(response.status, 200);
  assert.equal(response.body, "<h1>home</h1>");
});

test("revalidates with an ETag", async (t) => {
  const { call } = await fixture(t, liveSite);
  const first = await call("/style.css");
  const second = await call("/style.css", { headers: { "if-none-match": String(first.headers.etag) } });
  assert.equal(second.status, 304);
});

test("redirect rules answer before any file is read", async (t) => {
  const site: LiveSite = { ...liveSite, config: { redirects: [{ source: "/old/:slug", destination: "/new/:slug", type: 302 }] } };
  const { call } = await fixture(t, site);
  const response = await call("/old/x");
  assert.equal(response.status, 302);
  assert.equal(response.headers.location, "/new/x");
});

test("unknown hosts get a 404 page, not an error", async (t) => {
  const { call } = await fixture(t, null);
  const response = await call("/");
  assert.equal(response.status, 404);
  assert.match(response.body, /Nothing here yet/);
});

test("only GET and HEAD are served", async (t) => {
  const { call } = await fixture(t, liveSite);
  assert.equal((await call("/", { method: "POST" })).status, 405);
  const head = await call("/", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.body, "");
});

test("traversal and NUL bytes never reach the file map", async (t) => {
  const { call } = await fixture(t, liveSite);
  assert.equal((await call("/../../etc/passwd")).status, 404);
  assert.equal((await call("/%00")).status, 400);
});

test("a missing blob is a 502, not a broken response", async (t) => {
  const broken: LiveSite = {
    ...liveSite,
    files: new Map([["index.html", { path: "index.html", sha256: "c".repeat(64), size: 4, contentType: "text/html" }]]),
  };
  const { call } = await fixture(t, broken);
  assert.equal((await call("/")).status, 502);
});

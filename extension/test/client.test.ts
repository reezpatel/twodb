import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { ApiError, call, getApiKeyWorkspace, normalizeBase, remoteApi } from "../src/api/client.js";
import type { Config } from "../src/sync/types.js";

const cfg: Config = { base: "http://localhost:1234", apiKey: "twodb_sk_test", workspaceId: "w1", workspaceName: "W", userName: "User", machine: "Chrome" };

describe("Inkeep extension HTTP client", () => {
  it("uses /apps/inkeep, Bearer auth, and a numeric-string revision", async () => {
    let request: { url?: string; auth?: string } = {};
    const server = createServer((req, res) => {
      request = { url: req.url, auth: req.headers.authorization };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ deletedFolderId: "d", rev: 2, full: true, folders: [], bookmarks: [] }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    try {
      const feed = await remoteApi({ ...cfg, base: `http://127.0.0.1:${address.port}` }).changes(12);
      assert.equal(request.url, "/apps/inkeep/sync/changes?since=12");
      assert.equal(request.auth, "Bearer twodb_sk_test");
      assert.equal(feed.rev, 2);
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  });

  it("decodes the nested Console error envelope and distinguishes reconnect/retry", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: "invalid_api_key", message: "Revoked" } }), { status: 401 });
    try {
      await assert.rejects(call(cfg, "/sync/changes?since=0"), (error: unknown) => error instanceof ApiError && error.message === "Revoked" && error.code === "invalid_api_key" && error.requiresReconnect && !error.retryable);
    } finally { globalThis.fetch = original; }
  });

  it("resolves workspace identity from only the API key", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input: any, init?: RequestInit) => {
      assert.equal(String(input), "https://console.example/api/api-key/workspace");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer twodb_sk_test");
      return Response.json({ workspace: { id: "key-workspace", name: "Bound workspace" } });
    };
    try {
      assert.deepEqual(await getApiKeyWorkspace("https://console.example", "twodb_sk_test"), { id: "key-workspace", name: "Bound workspace" });
      globalThis.fetch = async () => Response.json({});
      await assert.rejects(getApiKeyWorkspace("https://console.example", "twodb_sk_test"), /Update Console or use Console sign-in/);
      globalThis.fetch = async () => Response.json({}, { status: 404 });
      await assert.rejects(getApiKeyWorkspace("https://console.example", "twodb_sk_test"), /Update Console, then reconnect/);
    } finally { globalThis.fetch = original; }
  });

  it("chunks idempotent pushes into 200-op batches and reindexes partial failures", async () => {
    const original = globalThis.fetch;
    const sizes: number[] = [];
    globalThis.fetch = async (_input: any, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      sizes.push(body.ops.length);
      return new Response(JSON.stringify({ errors: body.ops.length === 200 ? [{ index: 1, error: "failed" }] : [] }), { status: 200 });
    };
    try {
      const ops = Array.from({ length: 201 }, (_, i) => ({ op: "deleteBookmark" as const, id: `id-${i}` }));
      assert.deepEqual(await remoteApi(cfg).push(ops), { errors: [{ index: 1, error: "failed" }] });
      assert.deepEqual(sizes, [200, 1]);
    } finally { globalThis.fetch = original; }
  });

  it("rejects credentials, remote HTTP and malformed Console URLs", () => {
    assert.equal(normalizeBase("https://console.example/"), "https://console.example");
    for (const url of ["https://user:pass@console.example", "https://console.example/?token=x", "http://console.example", "not-a-url"]) assert.throws(() => normalizeBase(url));
  });
});

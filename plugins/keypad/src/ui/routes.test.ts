import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { buildHref, buildSearch, joinBasePath, normalizeBasePath, parseDrawRoute, parseRoute, type HostSearch } from "./lib/host-router.js";
import { ApiError, createApiClient, RPC_PAYLOAD } from "./lib/api.js";
import { ASSET_URL_TTL_MS, assetIdOf, assetRef, clearAssetUrls, resolveAssetUrl } from "./lib/assets.js";
import { personSuggestions } from "./database/fields/editors/person-suggestions.js";

const context = (call: (method: string, payload?: unknown) => Promise<unknown>, routePath = "/"): ConsolePluginContext => ({
  pluginId: "two-draw",
  workspaceId: "workspace",
  spaceIds: ["space"],
  userId: "user",
  basePath: "/two-draw",
  routePath,
  call: call as ConsolePluginContext["call"],
  navigate: () => undefined,
});

describe("host router", () => {
  it("parses the plugin-relative route and decodes record ids", () => {
    assert.deepEqual(parseDrawRoute("/"), { name: "index" });
    assert.deepEqual(parseDrawRoute("/all"), { name: "all" });
    assert.deepEqual(parseDrawRoute("/trash/"), { name: "trash" });
    assert.deepEqual(parseDrawRoute("/abc"), { name: "record", id: "abc" });
    assert.deepEqual(parseDrawRoute("/rec%201"), { name: "record", id: "rec 1" });
    assert.deepEqual(parseDrawRoute("/a/b"), { name: "index" });
  });
  it("derives path + search from the host context and window.location", () => {
    assert.deepEqual(parseRoute({ basePath: "/two-draw", routePath: "/" }, ""), { path: "/", search: "" });
    assert.deepEqual(parseRoute({ basePath: "/two-draw", routePath: "/rec?peek=x" }, "?view=table"), { path: "/rec", search: "?view=table" });
    assert.deepEqual(parseRoute({ basePath: "/two-draw", routePath: "trash/" }, "peek=1"), { path: "/trash", search: "?peek=1" });
    assert.deepEqual(parseRoute({ basePath: undefined, routePath: "/two-draw/all" }, ""), { path: "/all", search: "" });
  });
  it("keeps navigation inside the plugin base", () => {
    assert.equal(normalizeBasePath(undefined), "/two-draw");
    assert.equal(joinBasePath("/two-draw", "/abc"), "/two-draw/abc");
    assert.equal(joinBasePath("/two-draw", "/two-draw/abc"), "/two-draw/abc");
    assert.equal(buildHref("/two-draw", "/abc?x=1#h"), "/two-draw/abc?x=1#h");
    assert.equal(buildHref("/two-draw", "/abc?x=1#h", "?peek=p"), "/two-draw/abc?peek=p#h");
    assert.equal(buildHref("/two-draw", "/", ""), "/two-draw");
  });
  it("merges search updates (null deletes, undefined is ignored)", () => {
    assert.equal(buildSearch("?peek=a&view=table", { view: null }), "?peek=a");
    assert.equal(buildSearch("?peek=a", { view: undefined } as unknown as HostSearch), "?peek=a");
    assert.equal(buildSearch("", { peek: "r1" }), "?peek=r1");
    assert.equal(buildSearch("?peek=a", { peek: null }), "");
  });
  it("navigate maps 1:1 onto host.navigate with the base path and merged search", async () => {
    const { createNavigate } = await import("./lib/host-router.js");
    const visited: string[] = [];
    const navigate = createNavigate({ basePath: "/two-draw", navigate: (p) => visited.push(p) }, "?peek=r1");
    navigate("/r2");
    navigate("/all", { search: { peek: null } });
    navigate("/r3", { search: { view: "board" } });
    navigate("/db?view=table");
    assert.deepEqual(visited, ["/two-draw/r2", "/two-draw/all", "/two-draw/r3?peek=r1&view=board", "/two-draw/db?view=table"]);
  });
});

describe("Two Draw API client", () => {
  const calls: { method: string; payload: unknown }[] = [];
  const record = {
    id: "rec",
    kind: "page",
    title: "T",
    icon: null,
    parentId: null,
    deletedAt: null,
    values: {},
    relations: {},
    content: null,
    fields: [],
    config: {},
    createdAt: "",
    updatedAt: "",
    databaseId: null,
    ancestors: [],
    isDefaultDatabase: false,
    cover: null,
    isFavorite: false,
  };
  const client = createApiClient(
    context(async (method, payload) => {
      calls.push({ method, payload });
      if (["records.patch", "records.trash", "records.restore", "records.deleteForever", "fields.delete", "views.delete", "trash.empty"].includes(method))
        return { ok: true };
      if (method === "records.backlinks") return { backlinks: [] };
      if (method === "search.query") return { hits: [] };
      if (method === "trash.list") return { items: [] };
      if (method === "records.values.set") return record;
      if (method === "tree.get") return { nodes: [], favorites: [], defaultDatabaseId: "notes" };
      if (method === "databases.query") return { rows: [], total: 0, relations: {} };
      if (method === "records.children") return { nodes: [] };
      if (method === "records.get") {
        if ((payload as { id: string }).id !== record.id) throw new Error("not_found");
        return record;
      }
      if (method === "fields.create") return { id: "f", name: "Status", type: "status", config: {} };
      if (method === "views.create") return { id: "v", name: "Board", type: "kanban", config: {} };
      if (method === "assets.url") return { url: "https://storage/get/signed" };
      if (method === "assets.create") return { id: "asset-1", url: "https://storage/put/signed" };
      throw new Error("not_found");
    }),
  );

  it("uses the plugin RPCs with the legacy payload shapes", async () => {
    assert.deepEqual(await client.tree(), { nodes: [], favorites: [], defaultDatabaseId: "notes" });
    await client.record("rec");
    assert.deepEqual(calls.at(-1), { method: "records.get", payload: { id: "rec" } });
    await client.children("rec");
    assert.deepEqual(calls.at(-1), { method: "records.children", payload: { id: "rec" } });
    await client.patchRecord("rec", { title: "New", icon: null });
    assert.deepEqual(calls.at(-1), { method: "records.patch", payload: { id: "rec", title: "New", icon: null } });
    await client.setValues("rec", { f: "x" });
    assert.deepEqual(calls.at(-1), { method: "records.values.set", payload: { id: "rec", values: { f: "x" } } });
    await client.query("db", { viewId: "v", search: "q", limit: 10 });
    assert.deepEqual(calls.at(-1), { method: "databases.query", payload: { id: "db", viewId: "v", search: "q", limit: 10 } });
    await client.createField("db", { name: "Status", type: "status", config: { options: [] }, position: 2 });
    assert.deepEqual(calls.at(-1), {
      method: "fields.create",
      payload: { databaseId: "db", name: "Status", type: "status", config: { options: [] }, position: 2 },
    });
    await client.createView("db", { name: "Board", type: "kanban" });
    assert.deepEqual(calls.at(-1), { method: "views.create", payload: { databaseId: "db", name: "Board", type: "kanban" } });
    await client.search("q", { kind: "database", limit: 5 });
    assert.deepEqual(calls.at(-1), { method: "search.query", payload: { q: "q", kind: "database", limit: 5 } });
    await client.trash("rec");
    assert.deepEqual(calls.at(-1), { method: "records.trash", payload: { id: "rec" } });
    assert.deepEqual(RPC_PAYLOAD.search("x"), { q: "x" });
  });

  it("maps host errors to ApiError (status 0, code = message)", async () => {
    await assert.rejects(
      () => client.record("missing"),
      (e: unknown) => e instanceof ApiError && e.status === 0 && e.code === "not_found" && e.message === "not_found",
    );
  });

  it("uploads through assets.create + presigned PUT", async () => {
    const puts: { url: string; method?: string; type?: string }[] = [];
    const { uploadAsset } = await import("./lib/api.js");
    const file = { name: "a.png", type: "image/png", size: 3 } as File;
    const result = await uploadAsset(
      async (method, payload) => {
        calls.push({ method, payload });
        return { id: "asset-9", url: "https://storage/put/signed" };
      },
      file,
      "rec",
      async (url, init) => {
        puts.push({ url, method: init.method, type: (init.headers as Record<string, string>)["content-type"] });
        return new Response(null, { status: 200 });
      },
    );
    assert.deepEqual(result, { id: "asset-9", url: "https://storage/put/signed" });
    assert.deepEqual(calls.at(-1), { method: "assets.create", payload: { name: "a.png", contentType: "image/png", size: 3, recordId: "rec" } });
    assert.deepEqual(puts, [{ url: "https://storage/put/signed", method: "PUT", type: "image/png" }]);
  });

  it("rejects when the storage PUT fails", async () => {
    const { uploadAsset } = await import("./lib/api.js");
    await assert.rejects(
      () =>
        uploadAsset(
          async () => ({ id: "a", url: "https://storage/put" }),
          { name: "a.png", type: "image/png", size: 1 } as File,
          undefined,
          async () => new Response(null, { status: 403 }),
        ),
      (e: unknown) => e instanceof ApiError && e.code === "upload_failed" && e.status === 403,
    );
  });
});

describe("asset resolver", () => {
  it("recognises durable references and builds them", () => {
    assert.equal(assetRef("a1"), "asset:a1");
    assert.equal(assetIdOf("asset:a1"), "a1");
    assert.equal(assetIdOf("/api/assets/a1"), "a1");
    assert.equal(assetIdOf("https://x/y.png"), null);
    assert.equal(assetIdOf(""), null);
  });
  it("caches presigned URLs for ~5 minutes and shares in-flight requests", async () => {
    clearAssetUrls();
    let fetched = 0;
    const fetcher = async (id: string) => {
      fetched++;
      return { url: `https://storage/get/${id}?sig=${fetched}` };
    };
    let now = 1_000_000;
    const first = resolveAssetUrl("a1", fetcher, now);
    assert.ok(first instanceof Promise);
    assert.equal(await first, "https://storage/get/a1?sig=1");
    const second = resolveAssetUrl("a1", fetcher, now);
    assert.equal(typeof second, "string");
    assert.equal(second, "https://storage/get/a1?sig=1");
    // 4 minutes later: still cached
    now += ASSET_URL_TTL_MS - 60_000;
    assert.equal(resolveAssetUrl("a1", fetcher, now), "https://storage/get/a1?sig=1");
    // past the TTL: refreshed
    now += 120_000;
    assert.equal(await resolveAssetUrl("a1", fetcher, now), "https://storage/get/a1?sig=2");
    assert.equal(fetched, 2);
    // concurrent misses share one request
    clearAssetUrls();
    const [x, y] = await Promise.all([resolveAssetUrl("a2", fetcher, now), resolveAssetUrl("a2", fetcher, now)]);
    assert.equal(x, y);
    assert.equal(fetched, 3);
    // unknown asset → null, not a throw
    assert.equal(await resolveAssetUrl("missing", async () => ({ url: null }), now), null);
    clearAssetUrls();
  });
});

describe("person field", () => {
  it("suggests names from the rows on screen", () => {
    const rows = [{ values: { owner: ["Ada", "Grace"] } }, { values: { owner: ["Ada", "  "] } }, { values: { owner: null } }];
    assert.deepEqual(personSuggestions(rows, "owner"), ["Ada", "Grace"]);
  });
});

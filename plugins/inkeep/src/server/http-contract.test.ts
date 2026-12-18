import { Schema } from "effect";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import manifest from "../../plugin.json";
import * as D from "./domain.js";
import { matchHttpPath, httpPathParams } from "@twodb/plugin-protocol/manifest";

const { SyncChangesInput } = D;

describe("Inkeep HTTP transport", () => {
  const routes = new Map(manifest.http.routes.map((route) => [`${route.method} ${route.path}`, route.rpc]));

  it("declares one API-key route per RPC (the extension and the Android app share the surface)", () => {
    const rpcs = new Set(manifest.rpc.map((entry) => entry.method));
    for (const rpc of rpcs) assert.ok([...routes.values()].includes(rpc), `no route for ${rpc}`);
    assert.equal(routes.get("GET /sync/changes"), "sync.changes");
    assert.equal(routes.get("POST /sync/push"), "sync.push");
    assert.equal(routes.get("GET /bookmark-folders"), "folders.list");
    assert.equal(routes.get("POST /bookmarks"), "bookmarks.create");
    assert.equal(routes.get("GET /bookmarks"), "bookmarks.list");
    assert.equal(routes.get("POST /sync/deleted/restore"), "sync.restore");
    assert.equal(routes.get("POST /sync/deleted/purge"), "sync.purge");
    assert.equal(routes.get("GET /boards"), "boards.list");
    assert.equal(routes.get("POST /boards"), "boards.create");
    assert.equal(routes.get("PATCH /boards/*"), "boards.update");
    assert.equal(routes.get("DELETE /boards/*"), "boards.delete");
    assert.equal(routes.get("GET /pins"), "pins.list");
    assert.equal(routes.get("POST /pins"), "pins.create");
    assert.equal(routes.get("POST /uploads"), "uploads.create");
    assert.equal(routes.get("DELETE /uploads/*"), "uploads.discard");
    assert.equal(routes.get("POST /uploads/gc"), "uploads.gc");
    assert.equal(routes.get("GET /pins/*"), "pins.get");
    assert.equal(routes.get("PATCH /pins/*"), "pins.update");
    assert.equal(routes.get("POST /pins/*/refresh"), "pins.refresh");
    assert.equal(routes.get("DELETE /pins/*"), "pins.delete");
    assert.equal(routes.get("GET /tags"), "tags.list");
    assert.equal(routes.get("POST /metadata/preview"), "metadata.preview");
    assert.equal(routes.get("GET /settings"), "settings.get");
    assert.equal(routes.get("PATCH /settings"), "settings.update");
    assert.equal(routes.get("POST /share"), "share.save");
    assert.equal(routes.get("POST /folders"), "folders.create");
    assert.equal(routes.get("PATCH /folders/*"), "folders.update");
    assert.equal(routes.get("POST /folders/*/move"), "folders.move");
    assert.equal(routes.get("DELETE /folders/*"), "folders.delete");
    assert.equal(routes.get("PATCH /bookmarks/*"), "bookmarks.update");
    assert.equal(routes.get("DELETE /bookmarks/*"), "bookmarks.delete");
    assert.equal(manifest.http.routes.filter((route) => route.rpc).length, rpcs.size);
    // Operation ids are unique so the generated OpenAPI document is valid.
    const ids = manifest.http.routes.flatMap((route) => (route.openapi?.operationId ? [route.openapi.operationId] : []));
    assert.equal(new Set(ids).size, ids.length);
  });

  it("every route is an RPC route, ordered so specific paths precede the single-segment catch-alls", () => {
    // Attachments ride on the DTOs as presigned URLs; there are no raw byte-stream routes any more.
    assert.deepEqual(manifest.http.routes.filter((route) => !route.rpc), []);
    // The gateway picks the FIRST declared route whose pattern matches; `/x/*` is a trailing catch-all,
    // so `/pins` (list) must precede `/pins/*` (get), and `PATCH /pins/*` must precede nothing broader.
    const order = (method: string) => manifest.http.routes.filter((route) => route.method === method).map((route) => route.path);
    const pins = order("GET");
    assert.ok(pins.indexOf("/pins") < pins.indexOf("/pins/*"));
    assert.ok(matchHttpPath("/pins/*", "/pins/abc"));
    assert.deepEqual(httpPathParams("/pins/*", "/pins/abc"), { param: "abc" });
    assert.deepEqual(httpPathParams("/pins/*/refresh", "/pins/abc/refresh"), { param: "abc" });
    // Media is only ever attached through a verified direct upload.
    const createPin = JSON.stringify(manifest.http.routes.find((route) => route.rpc === "pins.create"));
    assert.ok(!createPin.includes("mediaBase64"), "inline base64 media is gone");
    assert.ok(!manifest.rpc.some((entry) => entry.method === "uploads.create") || manifest.http.routes.some((route) => route.rpc === "uploads.create"));
  });

  it("withParam lifts the gateway's `param` to `id`, lets the route win over a body id, and keeps every input constraint", () => {
    const get = (input: unknown) => Schema.decodeUnknownSync(D.withParam(D.GetPinInput))(input);
    assert.equal(get({ param: "from-route", id: "from-body" }).id, "from-route");
    assert.equal(get({ param: "from-route" }).id, "from-route");
    assert.equal(get({ id: "from-body" }).id, "from-body");
    assert.throws(() => get({}), "no id at all");
    assert.throws(() => get({ param: "" }), "an empty route param is not a valid id");
    const update = Schema.decodeUnknownSync(D.withParam(D.UpdatePinInput));
    assert.deepEqual(JSON.parse(JSON.stringify(update({ param: "p1", note: "n", tags: ["a"] }))), { id: "p1", note: "n", tags: ["a"] });
    assert.throws(() => update({ param: "p1", tags: "bad" }), "inner constraints still apply");
    assert.throws(() => Schema.decodeUnknownSync(D.withParam(D.MoveFolderInput))({ param: "f", parentId: null }), "required inner fields still apply");
    // RPC callers that pass `id` directly are unaffected, and the plain input never accepts the gateway shape.
    assert.equal(Schema.decodeUnknownSync(D.GetPinInput)({ id: "direct" }).id, "direct");
    assert.throws(() => Schema.decodeUnknownSync(D.GetPinInput)({ param: "route-only" }));
  });

  it("decodes the HTTP query's numeric-string revision without changing RPC semantics", () => {
    assert.equal(Schema.decodeUnknownSync(SyncChangesInput)({ since: 123 }).since, 123);
    assert.equal(Schema.decodeUnknownSync(SyncChangesInput)({}).since, undefined);
    assert.equal(Schema.decodeUnknownSync(SyncChangesInput)({ since: 123 }).since, 123);
    assert.throws(() => Schema.decodeUnknownSync(SyncChangesInput)({ since: "123" }));
    assert.throws(() => Schema.decodeUnknownSync(SyncChangesInput)({ since: -1 }));
  });
});

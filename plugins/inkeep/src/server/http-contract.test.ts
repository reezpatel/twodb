import { Schema } from "effect";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import manifest from "../../plugin.json";
import { SyncChangesInput } from "./domain.js";

describe("Inkeep extension HTTP transport", () => {
  it("declares a narrow API-key surface backed by existing RPCs", () => {
    const routes = new Map(manifest.http.routes.map((route) => [`${route.method} ${route.path}`, route.rpc]));
    for (const [key, rpc] of [
      ["GET /sync/changes", "sync.changes"],
      ["POST /sync/push", "sync.push"],
      ["GET /bookmark-folders", "folders.list"],
      ["POST /bookmarks", "bookmarks.create"],
      ["GET /bookmarks", "bookmarks.list"],
      ["POST /sync/deleted/restore", "sync.restore"],
      ["POST /sync/deleted/purge", "sync.purge"],
      ["GET /boards", "boards.list"],
      ["GET /settings", "settings.get"],
      ["POST /pins", "pins.create"],
    ]) assert.equal(routes.get(key), rpc, key);
    assert.equal(manifest.http.routes.filter((route) => route.rpc).length, 10);
  });

  it("decodes the HTTP query's numeric-string revision without changing RPC semantics", () => {
    assert.equal(Schema.decodeUnknownSync(SyncChangesInput)({ since: 123 }).since, 123);
    assert.equal(Schema.decodeUnknownSync(SyncChangesInput)({}).since, undefined);
    assert.equal(Schema.decodeUnknownSync(SyncChangesInput)({ since: 123 }).since, 123);
    assert.throws(() => Schema.decodeUnknownSync(SyncChangesInput)({ since: "123" }));
    assert.throws(() => Schema.decodeUnknownSync(SyncChangesInput)({ since: -1 }));
  });
});

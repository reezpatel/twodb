import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fixture, reply } from "./harness";
import type { BrowserSyncReply } from "../src/api/keeper.generated";

describe("full reconciliation", () => {
  it("backup failure blocks root RPC, staging, and destructive changes", async () => {
    const { store, chrome, engine, api } = await fixture();
    const before = await chrome.bookmarks.getSubTree("1");
    store.failWrites = true;
    await assert.rejects(engine.saveRoots([{ chrome_id: "1", path: "Bookmarks bar", enabled: true }]));
    assert.equal(api.calls.filter((call) => call.method === "keeper.profile.roots").length, 0);
    assert.equal(chrome.fakeBookmarks.operations.length, 0);
    assert.deepEqual(await chrome.bookmarks.getSubTree("1"), before);
  });
  it("selected-root change creates a complete backup and durable full chunks", async () => {
    const { store, engine, api } = await fixture();
    await engine.saveRoots([{ chrome_id: "1", path: "Bookmarks bar", enabled: true }]);
    const state = (await store.read())!;
    assert.equal(state.backups.length, 1);
    assert.equal(state.backups[0]!.reason, "before-first-sync");
    assert.ok(state.reconcile);
    assert.ok(state.reconcile!.chunk_ids.length >= 1);
    assert.equal(Object.values(state.reconcile_chunks).flat().reduce((count, change) => count + (change.chunk?.count ?? 0), 0), 3);
    assert.ok(api.calls.some((call) => call.method === "keeper.profile.roots"));
    assert.equal(state.in_flight, null);
  });
  it("uploads bounded snapshot pages, resumes, then activates only after final manifest exchange", async () => {
    const { store, engine, api } = await fixture();
    await engine.saveRoots([{ chrome_id: "1", path: "Bookmarks bar", enabled: true }]);
    const initial = (await store.read())!;
    const generation = initial.reconcile!.generation;
    const seen: string[] = [];
    api.onSync = (request): BrowserSyncReply => {
      seen.push(request.batch_id);
      const response = reply(request);
      response.generation = generation;
      return response;
    };
    await engine.sync();
    const state = (await store.read())!;
    assert.ok(seen.some((id) => id.startsWith("reconcile_start_")));
    assert.ok(seen.some((id) => id.startsWith("snapshot_")));
    assert.ok(seen.some((id) => id.startsWith("reconcile_complete_")));
    assert.ok(seen.some((id) => id.startsWith("reconcile_finish_")));
    assert.equal(api.requests.filter((request) => request.activation).length, 1, "only the final manifest activates the snapshot");
    assert.equal(api.requests.at(-1)?.batch_id.startsWith("reconcile_finish_"), true);
    assert.equal(state.reconcile, null);
    assert.equal(Object.keys(state.reconcile_chunks).length, 0);
    assert.equal(state.in_flight, null);
  });
  it("disabling roots preserves mappings/backups and never implies deletions", async () => {
    const { store, engine } = await fixture();
    await store.transaction((state) => { state.nodes["11"] = { chrome_id: "11", kind: "bookmark", parent_chrome_id: "10", title: "one", url: "https://one.example", position: 0, added_at: 1, present: true, keeper_row_id: "row", content_hash: "hash", root_chrome_id: "1", mapping_generation: "generation-1" }; });
    await engine.saveRoots([{ chrome_id: "1", path: "Bookmarks bar", enabled: false }]);
    const state = (await store.read())!;
    assert.equal(state.nodes["11"]!.keeper_row_id, "row");
    assert.equal(state.outbox.filter((operation) => operation.operation === "remove").length, 0);
    assert.equal(state.reconcile, null);
  });
  it("repeated reconciliation does not create five near-identical backups", async () => {
    const { store, engine } = await fixture();
    await engine.saveRoots([{ chrome_id: "1", path: "Bookmarks bar", enabled: true }]);
    await store.transaction((state) => { state.reconcile = null; state.reconcile_chunks = {}; });
    await engine.prepareReconciliation("generation-next");
    await engine.prepareReconciliation("generation-next-2");
    assert.equal((await store.read())!.backups.length, 1);
  });
});

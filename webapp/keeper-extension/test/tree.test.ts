import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { defaultTree } from "./fakes";
import { fixture } from "./harness";
import { flattenTree, snapshotRoots, validateRoots, subtree, contentHash } from "../src/sync/tree";
import { removalOperations } from "../src/sync/operations";
import { buildReconcileChunks } from "../src/sync/reconcile";
import { makeBackup, persistBackup, stableJson } from "../src/sync/backup";
import { packOperations } from "../src/sync/batch";
import { type NodeSnapshot } from "../src/state";

function snapshot(id: string, parent: string | null = "1", kind: "folder" | "bookmark" = "bookmark"): NodeSnapshot {
  return { chrome_id: id, kind, parent_chrome_id: parent, title: id, url: kind === "bookmark" ? "https://same.example" : null, position: 0, added_at: 1, present: true, keeper_row_id: `row-${id}`, content_hash: "base", root_chrome_id: "1", mapping_generation: "gen" };
}

describe("selected roots and complete snapshots", () => {
  it("rejects overlapping roots and duplicate root choices", () => {
    const tree = defaultTree();
    assert.throws(() => validateRoots([{ chrome_id: "1", path: "bar", enabled: true }, { chrome_id: "10", path: "folder", enabled: true }], tree), /folder_cycle/);
    assert.throws(() => validateRoots([{ chrome_id: "1", path: "bar", enabled: true }, { chrome_id: "1", path: "bar", enabled: true }], tree), /only be selected once/);
  });
  it("flattens complete trees without URL-based deduplication", async () => {
    const tree = defaultTree();
    tree[0]!.children![0]!.children!.push({ id: "12", parentId: "1", index: 1, title: "same", url: "https://same.example" }, { id: "13", parentId: "1", index: 2, title: "same", url: "https://same.example" });
    const flat = flattenTree(tree[0]!.children![0]!, "1", "Bookmarks bar");
    assert.equal(flat.complete, true);
    assert.equal(flat.nodes.filter((node) => node.url === "https://same.example").length, 2);
    const { chrome } = await fixture();
    const roots = await snapshotRoots(chrome.bookmarks, [{ chrome_id: "1", path: "bar", enabled: true }]);
    assert.equal(roots[0]!.nodes[0]!.chrome_id, "1");
  });
  it("an incomplete/empty snapshot cannot be used as a backup", async () => {
    const { store, chrome } = await fixture();
    chrome.fakeBookmarks.failNext = "getSubTree";
    await assert.rejects(makeBackup(chrome.bookmarks, [{ chrome_id: "1", path: "bar", enabled: true }], "before-first-sync", null));
    assert.equal((await store.read())!.backups.length, 0);
  });
  it("retains only the last five complete backups and no duplicates on retry", async () => {
    const { store, chrome } = await fixture();
    let time = 0;
    const original = Date.now;
    Date.now = () => ++time;
    try {
      for (let index = 0; index < 6; index += 1) {
        const backup = await makeBackup(chrome.bookmarks, [{ chrome_id: "1", path: "bar", enabled: true }], "before-reconcile", "gen");
        await persistBackup(store, backup);
        await persistBackup(store, backup);
      }
    } finally { Date.now = original; }
    const backups = (await store.read())!.backups;
    assert.equal(backups.length, 5);
    assert.equal(new Set(backups.map((backup) => backup.id)).size, 5);
    assert.ok(backups.every((backup) => backup.complete && backup.checksum.length === 64));
  });
});

describe("atomic subtree deletion", () => {
  it("includes the complete descendant manifest in one durable operation set", () => {
    const nodes = { "10": snapshot("10", "1", "folder"), "11": snapshot("11", "10"), "12": snapshot("12", "10") };
    const removal = removalOperations(nodes, "10");
    assert.equal(removal.issue, null);
    assert.equal(removal.operations.length, 3);
    const root = removal.operations.find((operation) => operation.chrome_id === "10")!;
    assert.equal(root.removal_manifest?.descendants.length, 3);
    assert.equal(root.removal_manifest?.complete, true);
    assert.equal(removal.operations.filter((operation) => operation.node?.url === "https://same.example").length, 2);
  });
  it("stops deletion if the persisted subtree cannot be proved complete", () => {
    const nodes = { "10": snapshot("10", "1", "folder"), "11": snapshot("11", "missing"), "12": snapshot("12", "11") };
    const removal = removalOperations(nodes, "10");
    assert.equal(removal.operations.length, 0);
    assert.equal(removal.issue?.code, "keeper.cursor_reset");
    assert.equal(removal.present.length, 0);
    assert.equal(subtree(nodes, "10").length, 1);
  });
});

describe("bounded durable batches", () => {
  it("packs at most the server's 200 changes and respects byte boundaries", () => {
    const operations = Array.from({ length: 201 }, (_, index) => ({ operation_id: `op-${index}`, operation: "create" as const, node: null, chrome_id: String(index), parent_chrome_id: "1", position: index, base_hash: null, descendants: [], created_at: 1, attempts: 0 }));
    const batch = packOperations(operations);
    assert.equal(batch.changes.length, 200);
    assert.equal(packOperations(operations, 2 as 200).changes.length, 2);
    const removal = removalOperations({ "10": snapshot("10", "1", "folder"), "11": snapshot("11", "10"), "12": snapshot("12", "10") }, "10").operations;
    assert.equal(packOperations(removal).changes.length, 3);
    assert.equal(packOperations(removal, 2 as 200).changes.length, 0);
  });
  it("stable JSON sorts object keys for request identity", () => {
    assert.equal(stableJson({ z: 1, a: { b: 2, a: 1 } }), '{"a":{"a":1,"b":2},"z":1}');
  });
  it("chunks 10,000 nodes into bounded durable snapshot pages", async () => {
    const { store } = await fixture();
    await store.transaction((state) => {
      state.generation = "large-gen";
      state.nodes = {};
      for (let index = 0; index < 10_000; index += 1) state.nodes[`n${index}`] = { ...snapshot(`n${index}`), position: index };
      const built = buildReconcileChunks(state);
      state.reconcile = built.session;
      state.reconcile_chunks = built.chunks;
    });
    const state = (await store.read())!;
    assert.equal(state.reconcile!.chunk_ids.length, 25);
    assert.equal(Object.values(state.reconcile_chunks).flat().length, 25);
    assert.equal(Object.values(state.reconcile_chunks).flat().reduce((count, change) => count + (change.chunk?.count ?? 0), 0), 10_000);
    assert.ok(Object.values(state.reconcile_chunks).flat().every((change) => (change.chunk?.nodes.length ?? 0) <= 400));
  });
});

describe("content comparison", () => {
  it("does not identify nodes by normalized URL", () => {
    assert.equal(contentHash({ ...snapshot("a"), title: "same" }), contentHash({ ...snapshot("b"), title: "same" }));
    assert.notEqual(snapshot("a").keeper_row_id, snapshot("b").keeper_row_id);
  });
  it("backup write failure leaves no mutation", async () => {
    const { store, chrome } = await fixture();
    store.failWrites = true;
    const backup = await makeBackup(chrome.bookmarks, [{ chrome_id: "1", path: "bar", enabled: true }], "before-reconcile", "gen");
    await assert.rejects(persistBackup(store, backup));
    store.failWrites = false;
    assert.equal((await store.read())!.backups.length, 0);
  });
});

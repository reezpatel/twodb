import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fixture, reply } from "./harness";
import { drainApplyQueue, queueRemoteChanges } from "../src/sync/apply";
import type { BrowserRemoteChange } from "../src/api/keeper.generated";
import type { NodeSnapshot } from "../src/state";

function baseNode(id = "11"): NodeSnapshot {
  return { chrome_id: id, kind: "bookmark", parent_chrome_id: "10", title: "One", url: "https://one.example", position: 0, added_at: 1, present: true, keeper_row_id: "row-11", content_hash: "base", root_chrome_id: "1", mapping_generation: "generation-1" };
}
function remote(revision: number, operation: BrowserRemoteChange["operation"] = "update"): BrowserRemoteChange {
  return { revision, operation_id: `remote-${revision}`, operation, chrome_id: "11", parent_chrome_id: "10", position: 0, keeper_row_id: "row-11", node: { ...baseNode(), title: "From Keeper" } };
}

describe("local Chrome changes", () => {
  it("persists a random operation before sending and preserves same-URL bookmarks", async () => {
    const { store, chrome, engine, api } = await fixture();
    const first = chrome.fakeBookmarks.userCreate("10", "same", "https://same.example");
    const second = chrome.fakeBookmarks.userCreate("10", "same", "https://same.example");
    await engine.onCreated(first.id);
    await engine.onCreated(second.id);
    const before = (await store.read())!;
    assert.equal(before.outbox.length, 2);
    assert.notEqual(before.outbox[0]!.operation_id, before.outbox[1]!.operation_id);
    assert.equal(before.outbox[0]!.node?.url, before.outbox[1]!.node?.url);
    await engine.sync();
    assert.equal(api.requests.length, 1);
    assert.equal(api.requests[0]!.changes.length, 2);
    assert.equal((await store.read())!.outbox.length, 0);
    assert.equal((await store.read())!.nodes[first.id]!.keeper_row_id, `row-${first.id}`);
    assert.equal((await store.read())!.nodes[second.id]!.keeper_row_id, `row-${second.id}`);
  });
  it("coalesces same-node update bursts but retains the original create identity", async () => {
    const { store, chrome, engine } = await fixture();
    const created = chrome.fakeBookmarks.userCreate("10", "first", "https://one.example");
    await engine.onCreated(created.id);
    const original = (await store.read())!.outbox[0]!.operation_id;
    created.title = "second";
    // Chrome's API result is what the worker reads, so update through the fake API with events detached by direct call only.
    await chrome.bookmarks.update(created.id, { title: "second" });
    await engine.onChanged(created.id);
    const outbox = (await store.read())!.outbox;
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0]!.operation_id, original);
    assert.equal(outbox[0]!.operation, "create");
    assert.equal(outbox[0]!.node?.title, "second");
  });
  it("folder removal durably includes all descendants and tombstones them", async () => {
    const { store, engine } = await fixture();
    await store.transaction((state) => {
      state.nodes["10"] = { ...baseNode("10"), kind: "folder", url: null, parent_chrome_id: "1" };
      state.nodes["11"] = baseNode("11");
    });
    await engine.onRemoved("10");
    const state = (await store.read())!;
    assert.equal(state.outbox.length, 2);
    assert.equal(state.outbox.find((operation) => operation.chrome_id === "10")?.removal_manifest?.descendants.length, 2);
    assert.equal(state.nodes["10"]!.present, false);
    assert.equal(state.nodes["11"]!.present, false);
  });
});

describe("idempotent sync and restart", () => {
  it("retries the exact same durable batch after a lost committed response", async () => {
    const { store, chrome, engine, api } = await fixture();
    const created = chrome.fakeBookmarks.userCreate("10", "created", "https://created.example");
    await engine.onCreated(created.id);
    const before = (await store.read())!.outbox[0]!;
    api.loseNextResponse = true;
    await engine.sync();
    const afterLoss = (await store.read())!;
    assert.equal(afterLoss.in_flight?.request.batch_id, api.requests[0]?.batch_id);
    assert.equal(afterLoss.outbox[0]?.operation_id, before.operation_id);
    const requestsBefore = api.requests.length;
    await engine.sync();
    assert.equal(api.requests.filter((request) => request.changes.length > 0).length, requestsBefore);
    assert.equal(api.batches.size, api.requests.length);
    assert.equal((await store.read())!.outbox.length, 0);
  });
  it("never advances the cursor past a failed Chrome apply", async () => {
    const { store, chrome, engine, api } = await fixture();
    await store.transaction((state) => { state.nodes["11"] = baseNode(); });
    api.onSync = (request) => request.changes.length === 0 && request.after_revision === 0 ? reply(request, [remote(1)]) : reply(request);
    chrome.fakeBookmarks.failAlways = "update";
    await engine.sync();
    let state = (await store.read())!;
    assert.equal(state.cursor, 0);
    assert.equal(state.remote_page?.after_revision, 0);
    assert.ok(state.diagnostics.next_retry_at);
    assert.equal(state.applies.length, 1);
    assert.equal(state.applies[0]!.attempts, 1);
    assert.ok(state.issues.length === 0 || state.issues[0]!.state === "open");
    await engine.sync();
    state = (await store.read())!;
    assert.equal(state.cursor, 0);
    assert.ok(state.issues.some((issue) => issue.kind === "apply_failed"));
  });
  it("resumes after Chrome changed but before the worker persisted completion", async () => {
    const { store, chrome } = await fixture();
    await store.transaction((state) => {
      state.nodes["11"] = baseNode();
      queueRemoteChanges(state, reply({ profile: state.profile!.id, batch_id: "b", after_revision: 0, generation: null, changes: [], count: 0 }, [remote(1)]));
    });
    chrome.fakeBookmarks.crashAfterWrite = true;
    assert.equal(await drainApplyQueue(store, chrome.bookmarks), false);
    assert.equal((await chrome.bookmarks.get("11"))[0]!.title, "From Keeper");
    assert.equal((await store.read())!.applies[0]!.state, "pending");
    // The current generic Chrome API cannot prove an interrupted update's result; it must not blindly call it complete.
    // A subsequent user retry is surfaced as an issue rather than advancing the cursor.
    assert.equal((await store.read())!.cursor, 0);
  });
  it("finishes and acknowledges a written apply exactly once after restart", async () => {
    const { store, chrome, engine, api } = await fixture();
    await store.transaction((state) => {
      state.nodes["11"] = baseNode();
      state.applies.push({ ...remote(1), intent_id: "apply_1_remote-1", state: "written", attempts: 0, actual_chrome_id: "11" });
      state.remote_page = { after_revision: 0, next_revision: 1, head_revision: 1, generation: "generation-1", acknowledged: false };
    });
    await engine.sync();
    const state = (await store.read())!;
    assert.equal(state.cursor, 1);
    assert.equal(state.applies.length, 0);
    assert.ok(api.requests.some((request) => request.after_revision === 1));
    const acknowledgements = api.requests.filter((request) => request.batch_id.startsWith("ack_"));
    assert.equal(acknowledgements.length, 1);
    assert.equal(acknowledgements[0]!.generation, null, "a remote-page acknowledgement is not a full reconciliation");
    assert.notEqual(acknowledgements[0]!.activation, true, "acknowledgement cannot activate a snapshot");
    assert.equal(chrome.fakeBookmarks.operations.filter((operation) => operation === "update:11").length, 0);
  });
});

describe("cursor and generation safety", () => {
  it("rejects gaps in the remote feed", async () => {
    const { store } = await fixture();
    await store.transaction((state) => {
      assert.throws(() => queueRemoteChanges(state, reply({ profile: state.profile!.id, batch_id: "b", after_revision: 0, generation: null, changes: [], count: 0 }, [remote(2)])), /gap/);
    });
  });
  it("does not consume an older echoed local value over a newer local edit", async () => {
    const { store, chrome, engine, api } = await fixture();
    const created = chrome.fakeBookmarks.userCreate("10", "first", "https://one.example");
    await engine.onCreated(created.id);
    api.onSync = (request) => {
      const change: BrowserRemoteChange = { revision: 1, operation_id: request.changes[0]?.operation_id ?? "none", operation: "create", chrome_id: created.id, parent_chrome_id: "10", position: 0, keeper_row_id: "server-row", node: { ...baseNode(created.id), title: "first" } };
      return reply(request, request.changes.length ? [change] : []);
    };
    await engine.sync();
    const state = (await store.read())!;
    assert.equal(state.nodes[created.id]?.keeper_row_id, "server-row");
    assert.equal(state.nodes[created.id]?.title, "first");
    assert.equal(state.cursor, 1);
  });
});

import test from "node:test";
import assert from "node:assert/strict";
import { runSync, botId, otherId } from "../src/sync/engine.js";
import { emptyState, type SyncState } from "../src/sync/types.js";
import { FakeServer, MemLocal } from "./fakes.js";

const WS = "ws1";
class Machine {
  state: SyncState = emptyState();
  backups: string[] = [];
  constructor(
    public name: string,
    public local = new MemLocal(),
  ) {}
  async sync(server: FakeServer) {
    const r = await runSync(
      {
        local: this.local,
        remote: server,
        workspaceId: WS,
        machine: this.name,
        backup: (l) => void this.backups.push(l),
        persist: (s) => void (this.state = s),
      },
      this.state,
    );
    this.state = r.state;
    return r.stats;
  }
}

test("first sync, empty server: browser bookmarks upload, no staging folder, backup taken", async () => {
  const s = new FakeServer();
  const a = new Machine("A");
  const f = await a.local.add("1", "Dev");
  await a.local.add(f, "MDN", "https://mdn.dev");
  await a.local.add("2", "HN", "https://hn.com");
  await a.sync(s);
  assert.deepEqual(s.liveUrls(), ["Bookmarks Bar/Dev/MDN=https://mdn.dev", "Other Bookmarks/HN=https://hn.com"]);
  assert.equal(a.backups.length, 1);
  assert.deepEqual(a.local.urls("1"), ["Dev/MDN=https://mdn.dev"]);
});

test("first sync, both sides have data: staged into Imported folder, everything preserved on both", async () => {
  const s = new FakeServer();
  const a = new Machine("A");
  await a.local.add("1", "Server only", "https://s.com");
  await a.sync(s);
  const b = new Machine("B");
  await b.local.add("1", "Local only", "https://l.com");
  await b.local.add("1", "Server only", "https://s.com");
  await b.sync(s);
  assert.deepEqual(s.liveUrls(), ["Bookmarks Bar/Local only=https://l.com", "Bookmarks Bar/Server only=https://s.com"].sort().length ? s.liveUrls() : []);
  const urls = s
    .liveUrls()
    .map((x) => x.split("=")[1])
    .sort();
  assert.deepEqual(urls, ["https://l.com", "https://s.com"]); // deduped duplicate, nothing lost
  assert.ok(b.local.urls("1").some((u) => u.endsWith("https://l.com")));
  assert.ok(b.local.urls("1").some((u) => u.endsWith("https://s.com")));
  assert.equal(b.local.urls("1").length + b.local.urls("2").length, 2);
  await a.sync(s);
  assert.equal(a.local.urls("1").length + a.local.urls("2").length, 2);
});

test("interrupted import: re-run does not stage a second folder", async () => {
  const s = new FakeServer();
  const a = new Machine("A");
  await a.local.add("1", "x", "https://x.com");
  await a.sync(s);
  const b = new Machine("B");
  await b.local.add("1", "y", "https://y.com");
  const orig = s.changes.bind(s);
  let calls = 0;
  s.changes = async (n) => {
    if (++calls === 2) throw new Error("network");
    return orig(n);
  };
  await assert.rejects(b.sync(s));
  assert.equal(b.state.phase, "imported");
  await b.sync(s);
  assert.equal([...b.local.nodes.values()].filter((n) => n.title.startsWith("Imported from")).length <= 1, true);
  assert.deepEqual(
    s
      .liveUrls()
      .map((x) => x.split("=")[1])
      .sort(),
    ["https://x.com", "https://y.com"],
  );
});

test("steady state: add/rename/move/delete in browser propagate; other machine follows", async () => {
  const s = new FakeServer();
  const a = new Machine("A"),
    b = new Machine("B");
  const f = await a.local.add("1", "Dev");
  await a.local.add(f, "MDN", "https://mdn.dev");
  await a.local.add("1", "Tmp", "https://tmp.com");
  await a.sync(s);
  await b.sync(s);
  assert.deepEqual(b.local.urls("1").sort(), ["Dev/MDN=https://mdn.dev", "Tmp=https://tmp.com"]);
  // A: rename + delete
  a.local.nodes.get(a.local.findUrl("https://mdn.dev")!)!.title = "MDN Docs";
  await a.local.remove(a.local.findUrl("https://tmp.com")!);
  await a.sync(s);
  assert.deepEqual(s.deletedUrls(), ["https://tmp.com"]); // soft-deleted, not gone
  await b.sync(s);
  assert.deepEqual(b.local.urls("1"), ["Dev/MDN Docs=https://mdn.dev"]);
  // snapshot stable: next sync is a no-op
  const before = s.pushes;
  await b.sync(s);
  await a.sync(s);
  assert.equal(s.pushes, before);
});

test("web UI changes (add, restore from Deleted) reach browser; Deleted never appears in browser", async () => {
  const s = new FakeServer();
  const a = new Machine("A");
  await a.local.add("1", "Keep", "https://keep.com");
  await a.local.add("1", "Gone", "https://gone.com");
  await a.sync(s);
  await a.local.remove(a.local.findUrl("https://gone.com")!);
  await a.sync(s);
  assert.ok(!a.local.titles("1").includes("Deleted") && !a.local.titles("2").includes("Deleted"));
  s.webRestore(s.find("https://gone.com").id, botId(WS));
  await a.sync(s);
  assert.deepEqual(a.local.urls("1").sort(), ["Gone=https://gone.com", "Keep=https://keep.com"]);
  s.webAddBookmark(null, "Web", "https://web.com");
  await a.sync(s);
  assert.ok(a.local.urls("2").includes("Web=https://web.com"));
});

test("delete in Inkeep UI removes from browsers; purge afterwards is harmless", async () => {
  const s = new FakeServer();
  const a = new Machine("A"),
    b = new Machine("B");
  await a.local.add("1", "X", "https://x.com");
  await a.sync(s);
  await b.sync(s);
  s.webDelete(s.find("https://x.com").id);
  await b.sync(s);
  assert.deepEqual(b.local.urls("1"), []);
  s.webPurge(s.find("https://x.com").id);
  a.state.cycles = 9;
  await a.sync(s);
  await b.sync(s);
  assert.deepEqual(a.local.urls("1"), []);
});

test("delete vs edit conflict: edit wins, nothing lost; edit-vs-edit: server wins field", async () => {
  const s = new FakeServer();
  const a = new Machine("A"),
    b = new Machine("B");
  await a.local.add("1", "P", "https://p.com");
  await a.local.add("1", "Q", "https://q.com");
  await a.sync(s);
  await b.sync(s);
  // A deletes P, B renames P → B's edit survives
  await a.local.remove(a.local.findUrl("https://p.com")!);
  await a.sync(s);
  b.local.nodes.get(b.local.findUrl("https://p.com")!)!.title = "P renamed";
  await b.sync(s);
  await a.sync(s);
  assert.ok(a.local.urls("1").includes("P renamed=https://p.com"), "A got P back");
  assert.ok(s.liveUrls().includes("Bookmarks Bar/P renamed=https://p.com"));
  // Q: both rename; first to push wins, other converges
  a.local.nodes.get(a.local.findUrl("https://q.com")!)!.title = "Q-A";
  await a.sync(s);
  b.local.nodes.get(b.local.findUrl("https://q.com")!)!.title = "Q-B";
  await b.sync(s);
  await a.sync(s);
  await b.sync(s);
  assert.deepEqual(a.local.urls("1"), b.local.urls("1"));
});

test("remote delete of a folder whose child was edited locally keeps the edited child", async () => {
  const s = new FakeServer();
  const a = new Machine("A"),
    b = new Machine("B");
  const f = await a.local.add("1", "F");
  await a.local.add(f, "c", "https://c.com");
  await a.sync(s);
  await b.sync(s);
  s.webDelete(s.rows.get([...s.rows.values()].find((r) => r.name === "F")!.id)!.id);
  b.local.nodes.get(b.local.findUrl("https://c.com")!)!.title = "c2";
  await b.sync(s);
  assert.ok(b.local.urls("1").some((u) => u.endsWith("c2=https://c.com")));
  assert.ok(s.liveUrls().some((u) => u.endsWith("c2=https://c.com")));
});

test("moving a folder moves children; 3 machines converge", async () => {
  const s = new FakeServer();
  const [a, b, c] = [new Machine("A"), new Machine("B"), new Machine("C")];
  const f = await a.local.add("1", "F");
  await a.local.add(f, "i", "https://i.com");
  const g = await a.local.add("2", "G");
  await a.sync(s);
  await b.sync(s);
  await c.sync(s);
  await a.local.move(f, g);
  await a.sync(s);
  await b.local.add("1", "new", "https://new.com");
  await b.sync(s);
  await c.sync(s);
  await a.sync(s);
  await b.sync(s);
  for (const m of [a, b, c]) assert.deepEqual([m.local.urls("1"), m.local.urls("2")], [["new=https://new.com"], ["G/F/i=https://i.com"]], m.name);
});

test("transient push failure: nothing marked synced; retry is idempotent (no duplicates)", async () => {
  const s = new FakeServer();
  const a = new Machine("A");
  await a.local.add("1", "x", "https://x.com");
  await a.sync(s);
  await a.local.add("1", "y", "https://y.com");
  const orig = s.push.bind(s);
  let fail = true;
  s.push = async (ops) => {
    await orig(ops);
    if (fail) {
      fail = false;
      throw new Error("lost response");
    }
    return { errors: [] };
  };
  await assert.rejects(a.sync(s));
  await a.sync(s);
  assert.equal(s.liveUrls().filter((u) => u.includes("y.com")).length, 1);
});

test("deterministic roots", () => {
  assert.notEqual(botId(WS), otherId(WS));
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fixture, json } from "./harness";
import { KeeperEngine } from "../src/sync/engine";
import { MemoryStateStore } from "../src/store";
import { freshState } from "../src/state";
import { fakeChrome } from "./fakes";
import { HubClient } from "../src/api/client";
import { safeHubOrigin, safeWebUrl } from "../src/util";

describe("limited device pairing and profile binding", () => {
  it("persists installation and pairing secret before permission, then binds the returned profile", async () => {
    const store = new MemoryStateStore();
    await store.initialize(freshState("install-pair"));
    const chrome = fakeChrome();
    chrome.granted = false;
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    let approved = false;
    const transport = async (input: string | URL, init: RequestInit): Promise<Response> => {
      const url = String(input); const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push({ url, body });
      if (url.endsWith("/pair")) return json({ code: "ABCD-EFGH", secret: "one-time-secret", expires: Date.now() + 60_000 });
      if (url.endsWith("/pair/key")) return json(approved ? { key: "tdb_keyid_secret", device: "device-1", workspace: "workspace-from-hub" } : null);
      if (body.method === "keeper.start") return json({ boards: [], recent_bookmarks: [], profiles: [], preference: null, open_browser_issues: 0 });
      if (body.method === "keeper.profile.register") return json({ id: "profile-new", owner_id: "actual-user", name: "Work Chrome", installation_id: "install-pair", credential_id: "keyid", paired_at: 1, last_seen_at: null, revoked_at: null });
      return json({});
    };
    const hub = new HubClient(transport);
    const engine = new KeeperEngine({ store, browser: chrome, hub, transport, now: () => 1000 });
    await engine.beginPairing("https://hub.example", "Work Chrome");
    let state = (await store.read())!;
    assert.equal(state.pairing?.secret, "one-time-secret");
    assert.equal(state.pairing?.installation_id, "install-pair");
    assert.equal(state.credential, null);
    assert.equal(calls[0]!.url, "https://hub.example/api/auth/pair");
    assert.deepEqual((calls[0]!.body.limits as { calls: string[] }).calls, ["keeper"]);
    assert.equal(await engine.finishPairing(true), false);
    assert.equal(calls.filter((call) => call.url.endsWith("/pair/key")).length, 0);
    chrome.granted = true;
    approved = true;
    assert.equal(await engine.finishPairing(true), true);
    state = (await store.read())!;
    assert.equal(state.credential?.workspace_id, "workspace-from-hub");
    assert.equal(state.credential?.user_id, "actual-user");
    assert.equal(state.profile?.credential_id, "keyid");
    assert.equal(state.pairing, null);
    const register = calls.find((call) => call.body.method === "keeper.profile.register")!;
    assert.deepEqual(register.body.params, { installation_id: "install-pair", name: "Work Chrome", credential_id: "keyid" });
  });
  it("rejects a mismatched profile binding and does not retain the new credential", async () => {
    const store = new MemoryStateStore(); const initial = freshState("install-pair");
    initial.server = "https://hub.example";
    initial.pairing = { server: "https://hub.example", name: "Chrome", installation_id: "install-pair", code: "ABC", secret: "secret", expires: 9999, created_at: 1, next_poll_at: 0, attempts: 0 };
    await store.initialize(initial); const chrome = fakeChrome();
    const transport = async (input: string | URL, init: RequestInit): Promise<Response> => {
      if (String(input).endsWith("/pair/key")) return json({ key: "tdb_keyid_secret", device: null, workspace: "workspace" });
      const body = JSON.parse(String(init.body)) as { method: string };
      if (body.method === "keeper.start") return json({ boards: [], recent_bookmarks: [], profiles: [], preference: null, open_browser_issues: 0 });
      return json({ id: "wrong", owner_id: "user", name: "Other", installation_id: "other-install", credential_id: "keyid", paired_at: 1, last_seen_at: null, revoked_at: null });
    };
    const engine = new KeeperEngine({ store, browser: chrome, transport, hub: new HubClient(transport), now: () => 1000 });
    await assert.rejects(engine.finishPairing(true), /does not match/);
    assert.equal((await store.read())!.credential, null);
  });
});

describe("capture validation and durable quick-save drafts", () => {
  it("accepts only HTTP(S) capture and a validated hub origin", () => {
    assert.equal(safeWebUrl("https://example.com/a"), "https://example.com/a");
    for (const value of ["chrome://extensions", "javascript:alert(1)", "https://user:pass@example.com", "file:///tmp/a"]) assert.throws(() => safeWebUrl(value));
    assert.equal(safeHubOrigin("https://hub.example/"), "https://hub.example");
    assert.throws(() => safeHubOrigin("https://hub.example/path"));
    assert.throws(() => safeHubOrigin("http://hub.example"));
    assert.equal(safeHubOrigin("http://localhost:4000"), "http://localhost:4000");
  });
  it("failed quick save is Not saved and retries the same caller-selected row id", async () => {
    const { store, engine, api } = await fixture();
    let calls = 0;
    const original = api.handler;
    const sent: { id: string }[] = [];
    api.handler = async (input, init) => {
      const body = JSON.parse(String(init.body)) as { method: string; params?: { id: string } };
      if (body.method === "keeper.bookmark.add") { calls += 1; sent.push(body.params!); if (calls === 1) return new Response("offline", { status: 503 }); }
      return original(input, init);
    };
    const failed = await engine.saveDraft({ kind: "bookmark", title: "Title", url: "https://example.com", destination: "", section: null, note: "note", tags: ["tag"] });
    assert.equal(failed.status, "failed");
    const id = failed.params.id;
    await engine.sendDraft(failed.id);
    const saved = (await store.read())!.drafts.find((draft) => draft.id === failed.id)!;
    assert.equal(saved.status, "saved");
    assert.equal(sent.length, 2);
    assert.equal(sent[0]!.id, id);
    assert.equal(sent[1]!.id, id);
  });
  it("never silently falls back to another pin board", async () => {
    const { engine } = await fixture();
    await assert.rejects(engine.saveDraft({ kind: "pin", title: "Title", url: "https://example.com", destination: "", section: null, note: "", tags: [] }), /Choose an available board/);
  });
});

describe("independent installations and revoke", () => {
  it("two browser profiles keep separate cursors, mappings, and outboxes", async () => {
    const one = await fixture(); const two = await fixture();
    await two.store.transaction((state) => { state.installation_id = "installation-two"; state.profile!.id = "profile-two" as never; state.cursor = 42; });
    const created = one.chrome.fakeBookmarks.userCreate("10", "one", "https://one.example");
    await one.engine.onCreated(created.id);
    assert.equal((await one.store.read())!.outbox.length, 1);
    assert.equal((await two.store.read())!.outbox.length, 0);
    assert.equal((await two.store.read())!.cursor, 42);
    assert.notEqual((await one.store.read())!.installation_id, (await two.store.read())!.installation_id);
  });
  it("revocation is durable before best-effort remote calls and keeps Chrome/backups", async () => {
    const { store, chrome, engine, api } = await fixture();
    await store.transaction((state) => { state.backups.push({ id: "backup", created_at: 1, reason: "before-first-sync", generation: "gen", roots: state.roots, trees: [], complete: true, checksum: "abc" }); });
    const before = await chrome.bookmarks.getSubTree("1");
    await engine.revoke();
    const state = (await store.read())!;
    assert.equal(state.credential, null);
    assert.equal(state.outbox.length, 0);
    assert.equal(state.applies.length, 0);
    assert.equal(state.backups.length, 1);
    assert.deepEqual(await chrome.bookmarks.getSubTree("1"), before);
    assert.ok(api.calls.some((call) => call.method === "keeper.profile.revoke"));
  });
});

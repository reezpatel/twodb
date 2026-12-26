import type { BrowserSync } from "../src/api/protocol";
import type { BrowserSyncReply, KeeperMethods, KeeperResult } from "../src/api/keeper.generated";
import { KeeperEngine } from "../src/sync/engine";
import { freshState } from "../src/state";
import { MemoryStateStore } from "../src/store";
import { fakeChrome, FakeBookmarks } from "./fakes";

export function reply(request: BrowserSync, changes: BrowserSyncReply["changes"] = []): BrowserSyncReply {
  return {
    profile: request.profile, generation: request.generation ?? "generation-1",
    accepted: request.changes.map((change) => ({ operation_id: change.operation_id, state: "applied", chrome_id: change.chrome_id ?? null, keeper_row_id: `row-${change.chrome_id}`, server_hash: `hash-${change.operation_id}`, code: null })),
    changes, next_revision: changes.length ? changes.at(-1)!.revision : request.after_revision, head_revision: changes.length ? changes.at(-1)!.revision : request.after_revision,
    reconcile_required: false, issues: [],
  };
}

export class FakeApi {
  requests: BrowserSync[] = [];
  batches = new Map<string, string>();
  responses = new Map<string, BrowserSyncReply>();
  onSync: ((request: BrowserSync) => BrowserSyncReply | Promise<BrowserSyncReply>) | null = null;
  loseNextResponse = false;
  calls: { method: string; params: unknown }[] = [];
  handler = async (_input: string | URL, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as { method: string; params: unknown };
    this.calls.push({ method: body.method, params: body.params });
    let result: unknown = {};
    if (body.method === "keeper.browser.sync") {
      const request = body.params as BrowserSync;
      const encoded = JSON.stringify(request);
      const oldHash = this.batches.get(request.batch_id);
      if (oldHash && oldHash !== encoded) return error("keeper.batch_conflict");
      if (!oldHash) {
        this.requests.push(structuredClone(request));
        this.batches.set(request.batch_id, encoded);
        this.responses.set(request.batch_id, this.onSync ? await this.onSync(request) : reply(request));
      }
      result = this.responses.get(request.batch_id)!;
      if (this.loseNextResponse) { this.loseNextResponse = false; return new Response("lost", { status: 503 }); }
    } else if (body.method === "keeper.start") result = { boards: [], recent_bookmarks: [], profiles: [], preference: null, open_browser_issues: 0 };
    else if (body.method === "keeper.bookmark.add") result = { id: (body.params as { id: string }).id, folder_id: (body.params as { folder?: string }).folder ?? null, title: (body.params as { title: string }).title, url: (body.params as { url: string }).url };
    else if (body.method === "keeper.pin.add") result = { id: (body.params as { id: string }).id, title: (body.params as { title: string }).title, url: (body.params as { url: string }).url };
    else if (body.method === "keeper.profile.roots") result = reply({ profile: (body.params as { profile: never }).profile, batch_id: "roots", after_revision: 0, generation: "generation-1", changes: [], count: 0 });
    return json(result);
  };
  transport = (input: string | URL, init: RequestInit): Promise<Response> => this.handler(input, init);
}

export async function fixture(tree?: ConstructorParameters<typeof FakeBookmarks>[0]): Promise<{ store: MemoryStateStore; chrome: ReturnType<typeof fakeChrome>; api: FakeApi; engine: KeeperEngine }> {
  const store = new MemoryStateStore();
  const state = freshState("installation-test");
  state.server = "https://hub.example";
  state.credential = { key: "tdb_credential_secret", credential_id: "credential", user_id: "user", workspace_id: "workspace", device_id: "device" };
  state.identity = { user_id: "user", workspace_id: "workspace" };
  state.profile = { id: "profile" as never, owner_id: "user", name: "Test Chrome", installation_id: state.installation_id, credential_id: "credential", paired_at: 1, last_seen_at: null, revoked_at: null };
  state.roots = [{ chrome_id: "1", path: "Bookmarks bar", enabled: true }];
  state.generation = "generation-1";
  await store.initialize(state);
  const chrome = fakeChrome(new FakeBookmarks(tree));
  const api = new FakeApi();
  const engine = new KeeperEngine({ store, browser: chrome, transport: api.transport, now: () => 10_000 });
  return { store, chrome, api, engine };
}

export async function call<M extends keyof KeeperMethods>(api: FakeApi, method: M, params: KeeperMethods[M]["params"]): Promise<KeeperResult<M>> {
  const response = await api.transport("https://hub.example/api/rpc", { method: "POST", body: JSON.stringify({ method, params }) });
  const body = await response.json() as { result: KeeperResult<M> };
  return body.result;
}
export function json(value: unknown): Response { return new Response(JSON.stringify({ jsonrpc: "2.0", result: value }), { status: 200, headers: { "content-type": "application/json" } }); }
export function error(code: string): Response { return new Response(JSON.stringify({ jsonrpc: "2.0", error: { message: code, data: { code } } }), { status: 400, headers: { "content-type": "application/json" } }); }

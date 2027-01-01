import assert from "node:assert/strict";
import { test } from "node:test";
import { HostError } from "@twodb/app-kit/lib";
import type { News, PageInfo } from "../api/folio.ts";
import type { Host } from "../host.ts";
import { Fake, PAGE, line } from "./fake.ts";
import { OpenPages } from "./pages.ts";
import { dropped, put, stepped, Tree } from "./tree.ts";
import { compare } from "./order.ts";

const info = (id: string, parent: string | null, place: string): PageInfo => ({ id, kind: "page", parent, place, title: id, icon: "", database: null, template: false, copying: false, edited_by: "me", edited_at: 1 });
const tree = () => new Tree([info("b", null, "a1"), info("a", null, "a0"), info("a1", "a", "a0"), info("a2", "a", "a1"), info("a21", "a2", "a0"), info("lost", "nowhere", "a5")]);
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: () => unknown) => {
  for (let i = 0; i < 400 && !what(); i++) await wait(2);
  assert.ok(what());
};

test("the tree in its order, and what is above a page", () => {
  const t = tree();
  assert.deepEqual(t.rows(new Set(["a"])).map((r) => `${r.depth}${r.page.id}${r.hasChildren ? "+" : ""}`), ["0a+", "1a1", "1a2+", "0b", "0lost"]);
  assert.deepEqual(t.path("a21").map((p) => p.id), ["a", "a2"]);
  // Two that are under each other must not hang the page.
  assert.ok(new Tree([info("x", "y", "a0"), info("y", "x", "a0")]).path("x").length < 3);
});
test("dropping a page", () => {
  const t = tree();
  assert.equal(dropped(t, "a", "a21", "inside"), undefined);
  assert.equal(dropped(t, "a", "a", "before"), undefined);
  assert.deepEqual(dropped(t, "b", "a", "inside"), { parent: "a" });
  assert.deepEqual(dropped(t, "b", "a1", "after"), { parent: "a", before: "a2" });
  assert.deepEqual(dropped(t, "b", "a", "before"), { parent: null, before: "a" });
  assert.deepEqual(dropped(t, "a1", "a", "after"), { parent: null, before: "b" });
  // Right before the one it is after already: it must not name itself.
  assert.deepEqual(dropped(t, "a2", "a1", "after"), { parent: "a", before: undefined });
  assert.deepEqual(stepped(t, "b", -1), { parent: null, before: "a" });
  assert.deepEqual(stepped(t, "a", 1), { parent: null, before: "lost" });
  assert.equal(stepped(t, "a", -1), undefined);
});
test("new places, also between equal ones", () => {
  const order = (list: { id: string; place: string }[], id: string, before?: string) => {
    const places = put(list, id, before);
    const all = new Map([...list.map((l) => [l.id, l.place] as const), ...places]);
    return [[...all].sort((a, b) => compare(a[1], b[1]) || compare(a[0], b[0])).map((a) => a[0]).join(""), places.size] as const;
  };
  const list = [{ id: "a", place: "a0" }, { id: "b", place: "a1" }, { id: "c", place: "a2" }];
  assert.deepEqual(order(list, "c", "a"), ["cab", 1]);
  assert.deepEqual(order(list, "a"), ["bca", 1]);
  assert.deepEqual(order(list, "new", "b"), ["anewbc", 1]);
  const equal = [{ id: "a", place: "a0" }, { id: "b", place: "a0" }, { id: "c", place: "a0" }];
  assert.equal(order(equal, "x", "b")[0], "axbc");
});

/** A window with everything: the text from `Fake`, titles, and a connection that can be cut. */
function open(o: { silence?: number } = {}) {
  const server = new Fake(["one"]);
  const w = server.window("me");
  const s = { offline: false, titles: [] as string[], streams: 0, gone: false, cut: () => {}, news: [] as string[][], errors: [] as string[], quiet: false };
  const call = w.host.call as (m: string, p: any) => Promise<unknown>;
  const host = {
    call: async (method: string, params: any) => {
      await wait(1);
      if (s.offline) throw new HostError("offline", "no");
      if (s.gone) throw new HostError("folio.not_found", "This is gone.");
      if (method !== "folio.page.change") return call(method, params);
      s.titles.push(params.title);
      server.info = { ...server.info, title: params.title, icon: params.icon };
      return server.info;
    },
    stream: (_: string, __: unknown, tell: (n: News) => void, stop: AbortSignal, heard: () => void) =>
      new Promise<void>((_, no) => {
        if (s.offline) return no(new HostError("offline", "no"));
        s.streams++;
        const ear = (n: News) => (heard(), tell(n));
        const end = () => (server.ears.delete(ear), no(new HostError(stop.aborted ? "cancelled" : "offline", "cut")));
        s.cut = end;
        stop.addEventListener("abort", end);
        if (s.quiet) return;
        server.ears.add(ear);
        ear("Ready");
      }),
  } as unknown as Host;
  const pages = new OpenPages({ host, onNews: (a) => s.news.push(a), onNamed: () => {}, onError: (e) => s.errors.push((e as HostError).code), onNotice: () => {}, times: { pause: 5, most: 20, retry: 5, ...o } });
  return { server, s, pages, stop: pages.start() };
}
const write = (store: NonNullable<ReturnType<OpenPages["open"]>["store"]>, id: string, text: string) => {
  const blocks = store.blocks().map((b) => (b.id === id ? line(text, id) : b));
  store.edit({ read: () => blocks, show: () => {} });
  store.changed({ added: [], edited: [id], deleted: [], together: [] }, false);
};

test("a title is saved while it is written, and theirs does not take it away", async () => {
  const { server, s, pages, stop } = open();
  const page = pages.open(server.info);
  await until(() => page.store);
  page.title.set({ title: "N" });
  assert.equal(pages.state.named.get(PAGE)?.title, "N");
  assert.equal(page.state.status, "saving");
  page.title.theirs({ title: "other", icon: "" });
  page.title.set({ title: "New" });
  await until(() => page.state.status === "saved");
  assert.deepEqual(s.titles, ["New"]);
  assert.equal(pages.state.named.size, 0);
  page.title.theirs({ title: "other", icon: "x" });
  assert.equal(page.state.title, "other");
  stop();
});
test("a page that was left goes on saving, and can be opened again", async () => {
  const { server, s, pages, stop } = open();
  const page = pages.open(server.info);
  await until(() => page.store);
  s.offline = true;
  write(page.store!, "b0", "mine");
  page.title.set({ title: "Mine" });
  pages.release(page);
  await until(() => pages.state.waiting.length);
  assert.deepEqual(pages.state.waiting, [{ id: PAGE, title: "Mine" }]);
  assert.ok(pages.hasUnsaved());
  assert.equal(await pages.save(), false);
  assert.equal(pages.open(server.info), page);
  assert.equal(pages.state.waiting.length, 0);
  pages.release(page);
  s.offline = false;
  await until(() => !pages.hasUnsaved() && !pages.find(PAGE));
  assert.deepEqual(server.texts(), ["mine"]);
  assert.deepEqual(s.titles, ["Mine"]);
  assert.equal(pages.state.waiting.length, 0);
  stop();
});
test("after a gap everything is read again", async () => {
  const { server, s, pages, stop } = open();
  const page = pages.open(server.info);
  await until(() => page.store && s.streams);
  s.offline = true;
  s.cut();
  await until(() => !pages.state.online);
  // Nobody hears this.
  server.put(line("theirs", "b0"), "a0");
  s.offline = false;
  await until(() => pages.state.online && s.streams > 1);
  await until(() => JSON.stringify(page.store!.blocks()).includes("theirs"));
  assert.ok(s.news.some((a) => a.includes("start") && a.includes("versions")));
  stop();
});
test("a connection without a word is given up", async () => {
  const { s, stop } = open({ silence: 15 });
  s.quiet = true;
  s.cut();
  await until(() => s.streams > 3);
  stop();
});
test("a page that is deleted keeps what was written, and comes back", async () => {
  const { server, s, pages, stop } = open();
  const page = pages.open(server.info);
  await until(() => page.store);
  s.gone = true;
  write(page.store!, "b0", "mine");
  pages.read(new Map());
  await until(() => page.state.gone);
  assert.ok(pages.hasUnsaved());
  assert.ok(JSON.stringify(page.store!.blocks()).includes("mine"));
  s.gone = false;
  pages.read(new Map([[PAGE, server.info]]));
  await until(() => !page.state.gone && !pages.hasUnsaved());
  assert.deepEqual(server.texts(), ["mine"]);
  stop();
});
test("one that never was there says so", async () => {
  const { server, s, pages, stop } = open();
  s.gone = true;
  const page = pages.open(server.info);
  await until(() => page.state.gone);
  s.gone = false;
  pages.read(new Map([[PAGE, server.info]]));
  await until(() => page.state.store);
  assert.equal(page.state.gone, false);
  stop();
});
test("closing a space saves its pages before ending their writers", async () => {
  const { server, s, pages, stop } = open();
  const page = pages.open(server.info);
  await until(() => page.store);
  write(page.store!, "b0", "written before leaving");
  stop();
  assert.equal(await pages.save(), true, JSON.stringify({ page: page.state, unsaved: pages.hasUnsaved() }));
  pages.dispose();
  assert.equal(pages.find(PAGE), undefined);
  assert.deepEqual(server.texts(), ["written before leaving"]);
  assert.equal(s.streams, 1);
});
test("a remount during the closing save keeps its writers for the next space view", async () => {
  const { server, pages, stop } = open();
  const page = pages.open(server.info);
  await until(() => page.store);
  write(page.store!, "b0", "kept over a remount");
  stop();
  const saving = pages.save();
  const again = pages.start();
  assert.equal(await saving, true);
  await wait(5);
  assert.equal(pages.find(PAGE), page);
  again();
  await wait(5);
  assert.equal(pages.find(PAGE), undefined);
  assert.deepEqual(server.texts(), ["kept over a remount"]);
});
test("ending gives up what is left, but not when it starts again at once", async () => {
  const { server, pages, stop } = open();
  const page = pages.open(server.info);
  stop();
  const again = pages.start();
  await wait(5);
  assert.equal(pages.find(PAGE), page);
  again();
  await wait(5);
  assert.equal(pages.find(PAGE), undefined);
});

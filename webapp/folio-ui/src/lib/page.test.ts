import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { plainText, sameBlock, type PageBlock, type Touched } from "@twodb/blocks/page";
import type { PageText } from "../api/folio.ts";
import { decide } from "./decide.ts";
import { Fake, line, PAGE } from "./fake.ts";
import { compare, placed, spread } from "./order.ts";
import { PageStore } from "./page.ts";

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: string, is: () => boolean) => {
  for (const end = Date.now() + 3000; !is(); await wait(2)) if (Date.now() > end) throw new Error(what + " did not happen");
};
/** An editor that is only a list, but tells the same as the real one. */
class Pad {
  now: PageBlock[];
  shown = 0;
  store: PageStore;
  notices: string[] = [];
  window: ReturnType<Fake["window"]>;
  constructor(f: Fake, by: string, t: TestContext, times: { pause?: number; most?: number; retry?: number } = {}) {
    this.window = f.window(by);
    this.store = new PageStore({ host: this.window.host, text: f.text(), pause: 5, most: 25, retry: 3, onNotice: (n) => this.notices.push(n), ...times });
    this.now = this.store.blocks();
    this.store.edit({ read: () => [...this.now], show: (b) => ((this.now = b), this.shown++) });
    const ear = (n: unknown) => void setTimeout(() => this.store.news((n as { Page: { blocks: string[] } }).Page.blocks), 0);
    f.ears.add(ear);
    t.after(() => (f.ears.delete(ear), this.store.end()));
  }
  /** As the editor does, from what differs. */
  to(next: PageBlock[], moved: string[] = []) {
    const [old, ids] = [new Map(this.now.map((b) => [b.id, b])), new Set(next.map((b) => b.id))];
    const t: Touched = { added: next.filter((b) => !old.has(b.id)).map((b) => b.id), edited: next.filter((b) => old.has(b.id) && !sameBlock(old.get(b.id)!, b)).map((b) => b.id), deleted: this.now.filter((b) => !ids.has(b.id)).map((b) => b.id), together: moved };
    const order = next.filter((b) => old.has(b.id)).map((b) => b.id).join() !== this.now.filter((b) => ids.has(b.id)).map((b) => b.id).join();
    this.now = next;
    this.store.changed(t, order);
  }
  write(id: string, text: string) {
    this.to(this.now.map((b) => (b.id === id ? line(text, id) : b)));
  }
  texts = () => this.now.map((b) => plainText(b));
  get status() {
    return this.store.state.status;
  }
  saved = () => until("saved", () => this.status === "saved");
}

test("places are few, in order, and stay short", () => {
  const map = new Map([["a", "a0"], ["b", "a1"], ["c", "a2"], ["d", "a2"]]);
  const at = (ids: string[]) => placed(ids, (id) => map.get(id));
  assert.deepEqual([...at(["a", "b", "c", "d"])], [], "two at the same place are in order by their id");
  assert.deepEqual([...at(["b", "a", "c"]).keys()].length, 1);
  assert.deepEqual([...at(["a", "x", "b"])], [["x", "a0V"]]);
  // Between two that have the same place there is none, so more get another one.
  const check = (ids: string[], places: Map<string, string>) => {
    const all = ids.map((id) => ({ id, p: places.get(id) ?? map.get(id)! }));
    for (let i = 1; i < all.length; i++) assert.ok(compare(all[i - 1]!.p, all[i]!.p) < 0 || (all[i - 1]!.p === all[i]!.p && all[i - 1]!.id < all[i]!.id), JSON.stringify(all));
  };
  for (const ids of [["a", "b", "c", "x", "d"], ["d", "c", "b", "a"], ["d", "x", "y", "a", "b", "c"]]) check(ids, at(ids));
  // Always at the same spot: some neighbours are placed again, but the places stay short.
  const list = ["first", "last"];
  map.set("first", "a0").set("last", "a1");
  for (let i = 0; i < 3000; i++) {
    list.splice(1, 0, "n" + i);
    for (const [id, p] of placed(list, (id) => map.get(id))) map.set(id, p);
  }
  check(list, new Map());
  assert.ok(Math.max(...list.map((id) => map.get(id)!.length)) <= 24);
  const many = spread(undefined, undefined, 5000);
  assert.ok(many.every((p, i) => !i || many[i - 1]! < p) && many.at(-1)!.length < 6);
  const inside = spread("a0", "a1", 5000);
  assert.ok(inside.every((p, i) => (i ? inside[i - 1]! : "a0") < p && p < "a1") && Math.max(...inside.map((p) => p.length)) < 7);
});

test("it saves after a pause, at the latest after a while, and one thing at a time", async (t) => {
  const f = new Fake(["one", "two"]);
  const p = new Pad(f, "me", t, { pause: 30, most: 90 });
  p.write("b0", "one!");
  assert.equal(p.status, "saving");
  assert.equal(f.writes.length, 0);
  await p.saved();
  assert.deepEqual(f.texts(), ["one!", "two"]);
  assert.deepEqual(f.writes.at(-1)!.groups, [[{ Edit: { id: "b0", version: 1, kind: "text", depth: 0, content: { text: [{ text: "one!" }] } } }]], "only what differs");
  // Typing without a pause.
  const from = Date.now();
  for (let i = 0; f.writes.length < 2; i++) {
    p.write("b1", "two" + i);
    await wait(5);
    assert.ok(Date.now() - from < 400, "it waits for ever");
  }
  await p.saved();
  // A slow network: what is typed meanwhile goes with the next.
  p.window.delay = () => 30;
  p.write("b0", "x");
  await until("the request", () => f.open === 1);
  p.write("b0", "xy");
  p.write("b1", "z");
  await p.saved();
  assert.deepEqual([f.texts(), f.mostOpen], [["xy", "z"], 1]);
  assert.equal(p.shown, 0, "one's own changes never come back into the editor");
  p.write("b0", "xy");
  await p.saved();
  const n = f.writes.length;
  await wait(60);
  assert.equal(f.writes.length, n, "nothing to save");
});

test("splitting and joining are one group, moving needs no version, a new page gets its first line", async (t) => {
  const f = new Fake(["onetwo", "three"]);
  const p = new Pad(f, "me", t);
  p.to([line("one", "b0"), line("two", "n"), p.now[1]!], ["b0", "n"]);
  await p.saved();
  assert.equal(f.writes.at(-1)!.groups.length, 1);
  p.to([line("onetwothree", "b0")], ["b0", "n", "b1"]);
  await p.saved();
  assert.deepEqual([f.writes.at(-1)!.groups.length, f.texts()], [1, ["onetwothree"]]);
  // Two edits that have nothing to do with each other are two groups.
  p.to([...p.now, line("a", "x"), line("b", "y")]);
  await p.saved();
  assert.equal(f.writes.at(-1)!.groups.length, 2);
  p.to([p.now[2]!, p.now[0]!, p.now[1]!]);
  await p.saved();
  assert.deepEqual(f.writes.at(-1)!.groups.map((g) => Object.keys(g[0]!)), [["Move"]]);
  assert.deepEqual(f.texts(), ["b", "onetwothree", "a"]);

  const empty = new Fake();
  const e = new Pad(empty, "me", t);
  assert.deepEqual(e.texts(), [""]);
  await wait(20);
  assert.equal(empty.writes.length, 0);
  e.write(e.now[0]!.id, "first");
  await e.saved();
  assert.deepEqual(empty.texts(), ["first"]);
});

test("others: what is not one's own is replaced, and what is, stays", async (t) => {
  const f = new Fake(["one", "two", "three"]);
  const [a, b] = [new Pad(f, "a", t), new Pad(f, "b", t)];
  a.write("b0", "ONE");
  b.write("b2", "THREE");
  await until("both", () => a.texts().join() === "ONE,two,THREE" && b.texts().join() === "ONE,two,THREE");
  // One moves it, the other writes in it.
  a.to([a.now[1]!, a.now[2]!, a.now[0]!]);
  b.write("b0", "One");
  await until("moved and written", () => a.texts().join() === "two,THREE,One" && b.texts().join() === a.texts().join());
  // One moves it in, the other writes in it.
  a.to(a.now.map((x) => (x.id === "b2" ? { ...x, depth: 1 } : x)));
  b.write("b2", "3");
  await until("both again", () => [a, b].every((p) => p.now.find((x) => x.id === "b2")!.depth === 1 && p.texts().join() === "two,3,One"));
  assert.equal(a.store.state.conflicts.size + b.store.state.conflicts.size, 0);
  assert.equal(a.status, "saved");
});

test("the same block: keep mine, keep theirs, keep both", async (t) => {
  const f = new Fake(["one", "two"]);
  const p = new Pad(f, "me", t);
  const clash = async (text = "mine") => {
    // The same as before would be no question.
    f.put(line("before", "b0"), "a0");
    p.store.news();
    await until("the start", () => p.texts()[0] === "before" && p.status === "saved");
    f.put(line("theirs", "b0"), "a0");
    p.write("b0", text);
    await until("the question", () => p.store.state.conflicts.has("b0"));
    assert.equal(p.status, "unsaved");
    assert.deepEqual(p.store.state.conflicts.get("b0")!.by, "other");
    assert.equal(plainText(p.store.state.conflicts.get("b0")!.theirs!), "theirs");
    assert.equal(p.texts()[0], text, "one's own text stays where it is");
    assert.equal(f.texts()[0], "theirs", "nothing is overwritten");
  };
  await clash();
  // The rest of the page is saved meanwhile.
  p.write("b1", "2");
  await until("the other block", () => f.texts()[1] === "2");
  p.write("b0", "mine!");
  await wait(30);
  assert.equal(f.texts()[0], "theirs");
  p.store.answer("b0", "mine");
  await p.saved();
  assert.deepEqual(f.texts(), ["mine!", "2"]);

  await clash();
  p.store.answer("b0", "theirs");
  await p.saved();
  assert.deepEqual([p.texts(), f.texts()], [["theirs", "2"], ["theirs", "2"]]);

  await clash("other text");
  p.store.answer("b0", "both");
  await p.saved();
  assert.deepEqual([p.texts(), f.texts()], [["theirs", "other text", "2"], ["theirs", "other text", "2"]]);

  // While it waits for an answer, the other one goes on.
  await clash();
  f.put(line("newer", "b0"), "a0");
  p.store.news();
  await until("the newer one", () => plainText(p.store.state.conflicts.get("b0")!.theirs!) === "newer");
  p.store.answer("b0", "theirs");
  await p.saved();
  assert.equal(f.texts()[0], "newer");
  // Both write the same.
  f.put(line("same", "b0"), "a0");
  p.write("b0", "same");
  await p.saved();
  assert.equal(p.store.state.conflicts.size, 0);
  // Deleting one's own version while the question is there shows theirs.
  await clash("gone");
  p.to(p.now.filter((b) => b.id !== "b0"));
  await until("theirs", () => p.texts()[0] === "theirs" && p.status === "saved");
});

test("deleted by somebody else while writing in it, and the other way round", async (t) => {
  const f = new Fake(["one", "two", "three"]);
  const p = new Pad(f, "me", t);
  f.blocks.delete("b0");
  p.write("b0", "mine");
  await until("the question", () => p.store.state.conflicts.has("b0"));
  assert.equal(p.store.state.conflicts.get("b0")!.theirs, undefined);
  assert.deepEqual(p.texts(), ["mine", "two", "three"], "it stays at its place");
  p.store.answer("b0", "mine");
  await p.saved();
  assert.deepEqual(f.texts(), ["mine", "two", "three"]);
  f.blocks.delete("b0");
  p.write("b0", "again");
  await until("the question", () => p.store.state.conflicts.has("b0"));
  p.store.answer("b0", "theirs");
  await p.saved();
  assert.deepEqual([p.texts(), f.texts()], [["two", "three"], ["two", "three"]]);
  // Not written in it: it simply goes away.
  f.blocks.delete("b1");
  p.store.news();
  await until("gone", () => p.texts().join() === "three");
  // Deleted here, written in there.
  f.put(line("three and more", "b2"), "a2");
  p.to([line("new")]);
  await until("it is back", () => p.texts().includes("three and more"));
  await p.saved();
  assert.equal(p.notices.length, 1);
  // Everything deleted by others: an empty line, which is not saved.
  f.blocks.clear();
  p.store.news();
  await until("empty", () => p.texts().join() === "" && p.now.length === 1);
  await wait(20);
  assert.deepEqual([f.texts(), p.status], [[], "saved"]);
});

test("a lost answer is no conflict, and nothing is there twice", async (t) => {
  const f = new Fake(["one"]);
  const p = new Pad(f, "me", t);
  let n = 0;
  p.window.cut = () => (++n === 1 ? "after" : undefined);
  p.to([line("ONE", "b0"), line("new", "n1")], ["b0", "n1"]);
  await until("the first try", () => n > 0);
  p.to([line("ONE!", "b0"), line("new", "n1"), line("third", "n2")]);
  await p.saved();
  assert.deepEqual([f.texts(), p.store.state.conflicts.size], [["ONE!", "new", "third"], 0]);
  // Deleted again before the answer to adding it came.
  n = 0;
  p.to([...p.now, line("short", "n3")]);
  await until("the try", () => n > 0);
  p.to(p.now.filter((b) => b.id !== "n3"));
  await p.saved();
  assert.deepEqual(f.texts(), ["ONE!", "new", "third"]);
});

test("the same text again, but written by somebody else, is not one's own lost save", async (t) => {
  const f = new Fake(["one"]);
  const p = new Pad(f, "me", t);
  let n = 0;
  p.window.cut = () => (++n === 1 ? "after" : undefined);
  p.write("b0", "one two");
  await p.saved();
  for (const text of ["one", "one two"]) {
    f.put(line(text, "b0"), "a0");
    p.store.news();
    await until(text, () => p.texts()[0] === text);
  }
  await p.saved();
  assert.deepEqual(f.texts(), ["one two"]);
});

test("moving a block does not take over the version of a text that was not seen", async (t) => {
  const f = new Fake(["one", "two"]);
  const p = new Pad(f, "me", t);
  // Without news.
  f.put(line("one of others", "b0"), "a0");
  p.window.delay = () => 10;
  p.to([p.now[1]!, p.now[0]!]);
  await until("the request", () => f.open > 0);
  p.to([p.now[0]!]);
  await p.saved();
  await until("both", () => f.texts().join() === p.texts().join());
  assert.ok(f.texts().includes("one of others"), "it was deleted without having been seen");
});

test("deleting, a lost answer, and undo", async (t) => {
  const f = new Fake(["one", "two"]);
  const p = new Pad(f, "me", t);
  let n = 0;
  p.window.cut = () => (++n === 1 ? "after" : undefined);
  const before = p.now;
  p.to([p.now[1]!]);
  await until("the try", () => f.writes.length > 0);
  p.to(before);
  await p.saved();
  assert.deepEqual([f.texts(), p.texts()], [["one", "two"], ["one", "two"]]);
});

test("without a network it says so, goes on trying, and saves everything later", async (t) => {
  const f = new Fake(["one"]);
  const p = new Pad(f, "me", t);
  p.window.cut = () => "before";
  p.write("b0", "two");
  await until("not saved", () => p.status === "unsaved");
  assert.deepEqual([p.store.state.offline, p.store.state.reason, p.store.hasUnsaved()], [true, "No connection", true]);
  assert.equal(await p.store.flush(), false);
  p.write("b0", "three");
  p.window.cut = undefined;
  assert.equal(await p.store.flush(), true);
  assert.deepEqual([f.texts(), p.status, p.store.state.offline], [["three"], "saved", false]);
  // The page was left: it is saved all the same.
  p.write("b0", "four");
  p.store.edit({ read: () => p.now, show: () => assert.fail("nobody looks any more") })();
  assert.equal(await p.store.flush(), true);
  assert.deepEqual(f.texts(), ["four"]);
});

test("a block that the server refuses waits for another edit, and the others are saved", async (t) => {
  const f = new Fake(["one", "two"]);
  const p = new Pad(f, "me", t);
  p.to([line("refuse", "b0"), line("TWO", "b1")]);
  await until("refused", () => p.store.state.refused.has("b0"));
  assert.deepEqual([p.status, p.store.state.reason, f.texts()], ["unsaved", "Not like this.", ["one", "TWO"]]);
  const n = f.writes.length;
  await wait(50);
  assert.equal(f.writes.length, n, "not tried again and again");
  p.write("b0", "fine");
  await p.saved();
  assert.deepEqual(f.texts(), ["fine", "TWO"]);
});

test("one's own news are not read each time, those of others are", async (t) => {
  const f = new Fake(["one", "two"]);
  const p = new Pad(f, "me", t, { pause: 20, most: 60 });
  for (let i = 0; i < 5; i++) {
    p.write("b0", "one" + i);
    await p.saved();
    await wait(5);
  }
  assert.equal(f.reads, 0);
  f.put(line("TWO", "b1"), "a1");
  f.tell({ Page: { id: PAGE, blocks: ["b1"] } });
  await until("the other", () => p.texts()[1] === "TWO");
  assert.equal(f.reads, 1);
});

test("what is decided for one block", () => {
  const [a, b, c] = ["a", "b", "c"].map((x) => line(x, "x")) as [PageBlock, PageBlock, PageBlock];
  const d = (mine?: PageBlock, base?: PageBlock, theirs?: PageBlock, more: { unsure?: (PageBlock | undefined)[]; asked?: boolean } = {}) => decide({ mine, base, theirs, unsure: more.unsure ?? [], asked: more.asked ?? false });
  assert.deepEqual(d(a, a, b), { show: b });
  assert.deepEqual(d(b, a, a), { show: b });
  assert.deepEqual(d(b, a, c), { show: b, ask: true });
  assert.deepEqual(d(b, a, undefined), { show: b, ask: true });
  assert.deepEqual(d(line("", "x"), a, undefined), {}, "an empty line is not worth a question");
  assert.deepEqual(d({ ...a, depth: 1 }, a, undefined), {});
  assert.deepEqual(d(undefined, a, { ...a, depth: 1 }), {}, "deleted here, only moved in there");
  assert.deepEqual(d(undefined, a, b), { show: b, back: true });
  assert.deepEqual(d(undefined, undefined, b), { show: b });
  assert.deepEqual(d(undefined, undefined, b, { unsure: [b] }), { show: undefined });
  assert.deepEqual(d(c, a, b, { unsure: [b] }), { show: c });
  assert.deepEqual(d(b, undefined, c, { unsure: [b] }), { show: c }, "they changed what was only here");
  assert.deepEqual(d(b, undefined, c, { unsure: [a, b] }), { show: b, ask: true }, "they may only have seen what was sent first");
  assert.deepEqual(d(a, a, c, { unsure: [b] }), { show: a, ask: true }, "taken back here, but they may have seen it");
  assert.deepEqual(d(a, a, undefined, { unsure: [b] }), { show: a, ask: true });
  assert.deepEqual(d(a, a, undefined, { unsure: [undefined] }), { show: a }, "one's own deletion, taken back by undo");
  assert.deepEqual(d(b, a, a, { asked: true }), { show: b, ask: true });
  assert.deepEqual(d(b, undefined, undefined, { asked: true }), { show: b, ask: true });
  assert.deepEqual(d(b, a, b, { asked: true }), { show: b });
});

/** Two people write at random, and the connection breaks at any point. Every word is written once and has to be somewhere. */
async function together(t: TestContext, seed: number, steps: number) {
  let x = seed * 7919 + 1;
  const r = () => ((x = (x * 48271) % 2147483647), x / 2147483647);
  const f = new Fake(["w1 w2", "w3", "", "w4"]);
  const asked: string[] = [];
  const pads = ["a", "b"].map((by) => new Pad(f, by, t, { pause: 3, most: 12, retry: 2 }));
  // What happened, for a run that fails.
  const log: string[] = [];
  const note = (who: string, what: string, blocks: PageBlock[]) => log.push(`${who} ${what}: ${blocks.map((b) => `${b.id.slice(-4)}=${plainText(b)}`).join(" | ")}`);
  pads.forEach((p, i) => {
    const who = "ab"[i]!;
    p.store.edit({ read: () => [...p.now], show: (b) => (note(who, "is shown", b), (p.now = b)) });
    const { to } = p;
    p.to = (next, moved) => (note(who, "writes", next), to.call(p, next, moved));
    const { call } = p.window.host as unknown as { call: (m: string, x: unknown) => Promise<unknown> };
    (p.window.host as unknown as { call: unknown }).call = (m: string, x: unknown) => (log.push(`${who} asks ${m} ${JSON.stringify((x as { groups?: unknown }).groups ?? "")}`), call(m, x).then((r) => (log.push(`${who} hears ${JSON.stringify((r as PageText).blocks?.map((b) => [b.id.slice(-4), b.version, plainText(b as PageBlock)]) ?? r)}`), r), (e) => (log.push(`${who} hears nothing`), Promise.reject(e))));
  });
  let broken = true;
  for (const p of pads) {
    p.window.cut = () => (broken && r() < 0.25 ? (r() < 0.5 ? "before" : "after") : undefined);
    p.window.delay = () => (r() < 0.5 ? 0 : Math.floor(r() * 6));
  }
  /** Words that somebody deleted on purpose. */
  const deleted = new Set<string>();
  let word = 10;
  const words = (b: PageBlock) => plainText(b).split(" ").filter(Boolean);
  const answer = (p: Pad) => {
    for (const [id, c] of p.store.state.conflicts) {
      const mine = p.now.find((b) => b.id === id);
      asked.push(id);
      const a = (["mine", "theirs", "both"] as const)[Math.floor(r() * 3)]!;
      // Whoever answers has seen what goes away.
      const [kept, gone] = [a === "mine" ? mine : a === "theirs" ? c.theirs : undefined, a === "mine" ? c.theirs : a === "theirs" ? mine : undefined];
      const keeps = new Set(kept ? words(kept) : []);
      for (const w of gone ? words(gone) : []) if (!keeps.has(w)) deleted.add(w);
      log.push(`answer ${id.slice(-4)} ${a}, theirs ${c.theirs && plainText(c.theirs)}`);
      p.store.answer(id, a);
    }
  };
  for (let i = 0; i < steps; i++) {
    const p = pads[Math.floor(r() * 2)]!;
    const now = [...p.now];
    const at = Math.floor(r() * now.length);
    const b = now[at]!;
    const say = (ws: string[]) => ws.join(" ");
    const w = words(b);
    const k = r();
    if (k < 0.45) p.write(b.id, say([...w, "w" + word++]));
    else if (k < 0.6) {
      const n = line(say(w.slice(1)));
      now.splice(at, 1, line(say(w.slice(0, 1)), b.id), n);
      p.to(now, [b.id, n.id]);
    } else if (k < 0.7 && at) {
      now.splice(at - 1, 2, line(say([...words(now[at - 1]!), ...w]), now[at - 1]!.id));
      p.to(now, [now[at - 1]!.id, b.id]);
    } else if (k < 0.8) {
      now.splice(at, 1);
      now.splice(Math.floor(r() * (now.length + 1)), 0, b);
      p.to(now);
    } else if (k < 0.87 && now.length > 1) {
      w.forEach((x) => deleted.add(x));
      p.to(now.filter((x) => x !== b));
    } else if (k < 0.93) p.to(now.map((x) => (x === b ? { ...x, depth: Math.floor(r() * 3) } : x)));
    else answer(p);
    if (r() < 0.5) await wait(Math.floor(r() * 8));
  }
  broken = false;
  const end = Date.now() + 5000;
  while (pads.some((p) => p.store.hasUnsaved()) || pads[0]!.texts().join("|") !== pads[1]!.texts().join("|") || f.texts().filter(Boolean).join("|") !== pads[0]!.texts().filter(Boolean).join("|")) {
    if (Date.now() > end) assert.fail(`seed ${seed}: they stay different: ${JSON.stringify([f.texts(), ...pads.map((p) => [p.texts(), p.store.state])])}`);
    pads.forEach(answer);
    // As after a lost connection.
    pads.forEach((p) => p.store.news());
    await wait(5);
  }
  const there = new Set(f.texts().flatMap((x) => x.split(" ")));
  for (let i = 1; i < word; i++) if (i < 5 || i >= 10) assert.ok(there.has("w" + i) || deleted.has("w" + i), `seed ${seed}: w${i} is gone, of ${JSON.stringify(f.texts())}\n${log.filter((l, n) => l.includes("w" + i) || log[n - 1]?.includes("w" + i)).join("\n")}`);
  assert.equal(new Set(f.sorted().map((b) => b.id)).size, f.blocks.size);
  pads.forEach((p) => p.store.end());
  return asked.length;
}
test("two people at random, with a connection that breaks: both end equal and no text goes away without a question", { timeout: 120_000 }, async (t) => {
  let asked = 0;
  const count = Number(process.env["SEEDS"] ?? 300);
  for (let from = 0; from < count; from += 50) {
    const all = await Promise.all(Array.from({ length: Math.min(50, count - from) }, (_, i) => together(t, from + i + 1, 30)));
    asked += all.reduce((a, b) => a + b, 0);
  }
  assert.ok(asked > 50, `the questions were tried too, ${asked} times`);
});

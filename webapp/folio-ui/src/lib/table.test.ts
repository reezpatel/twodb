import assert from "node:assert/strict";
import { test } from "node:test";
import { HostError, newId } from "@twodb/app-kit/lib";
import type { Cell, ListRows, RowInfo, RowPage, SavedRows, SaveRows } from "../api/folio.ts";
import type { Host } from "../host.ts";
import { sameCell } from "./cells.ts";
import { compare, spread } from "./order.ts";
import { Table } from "./table.ts";

const N = "N".padEnd(26, "0");
const wait = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));
const idOf = (n: number) => "R" + String(n).padStart(25, "0");
/** Rows as the server keeps them, with its rules. The marks are places and ids, as there. */
class Server {
  rows = new Map<string, RowInfo>();
  cut = false;
  refuse?: string;
  /** So many calls are refused because there were too many. */
  limited = 0;
  calls = 0;
  reads = 0;
  delay = () => 0;
  /** Between reading a list and its answer. */
  between?: () => void;
  constructor(count: number) {
    spread(undefined, undefined, count).forEach((place, i) => this.rows.set(idOf(i), this.row(idOf(i), place, i)));
  }
  row = (id: string, place: string, n: number): RowInfo => ({ id, place, cells: { [N]: { Number: n } }, icon: "", text: false, picture: null });
  number = (id: string) => (this.rows.get(id)?.cells[N] as { Number: number } | undefined)?.Number;
  set(id: string, cell?: Cell) {
    const r = structuredClone(this.rows.get(id)!);
    cell ? (r.cells[N] = cell) : delete r.cells[N];
    this.rows.set(id, r);
  }
  private list({ sort, after, count }: ListRows): RowPage {
    this.reads++;
    const byNumber = sort.length > 0;
    const key = (r: RowInfo) => [byNumber ? String((r.cells[N] as { Number: number } | undefined)?.Number ?? 1e9).padStart(12, "0") : "", r.place, r.id].join(" ");
    const all = [...this.rows.values()].map((r) => ({ r, k: key(r) })).sort((a, b) => compare(a.k, b.k)).filter((x) => !after || compare(x.k, after) > 0);
    const page = all.slice(0, count);
    return structuredClone({ rows: page.map((p) => p.r), titles: {}, next: all.length > count ? page.at(-1)!.k : null });
  }
  private save({ add, edit }: SaveRows): SavedRows {
    const there = edit.flatMap((e) => this.rows.get(e.id) ?? []);
    const conflict = there.length < edit.length || edit.some((e) => Object.entries(e.cells).some(([c, x]) => ((now) => !sameCell(now, x.to) && !sameCell(now, x.from))(this.rows.get(e.id)!.cells[c])));
    if (conflict) return structuredClone({ Conflict: { now: there } });
    for (const a of add) this.rows.set(a.id, { id: a.id, place: a.place, cells: a.cells, icon: "", text: false, picture: null });
    for (const e of edit) {
      const r = structuredClone(this.rows.get(e.id)!);
      if (e.place) r.place = e.place;
      for (const [c, x] of Object.entries(e.cells)) x.to ? (r.cells[c] = x.to) : delete r.cells[c];
      this.rows.set(e.id, r);
    }
    return structuredClone({ Saved: { rows: [...add, ...edit].map((x) => this.rows.get(x.id)!) } });
  }
  table() {
    const said: string[] = [];
    const host = {
      call: async (method: string, params: unknown) => {
        const sent = structuredClone(params);
        await wait(this.delay());
        if (this.cut) throw new HostError("offline", "The server cannot be reached.");
        this.calls++;
        if (this.limited) throw (this.limited--, new HostError("too_many_requests", "Too many requests."));
        if (this.refuse) throw new HostError("folio.value", this.refuse);
        const answer = method === "folio.row.list" ? this.list(sent as ListRows) : this.save(sent as SaveRows);
        if (method === "folio.row.list") this.between?.();
        await wait(this.delay());
        return answer;
      },
    } as unknown as Host;
    return Object.assign(new Table({ host, database: "d", onNotice: (t) => said.push(t), retry: 5, pause: 1 }), { said });
  }
}
const numbers = (l: { state: { rows: readonly RowInfo[] } }) => l.state.rows.map((r) => (r.cells[N] as { Number: number } | undefined)?.Number);
const quiet = async () => {
  for (let i = 0; i < 12; i++) await wait(2);
};
const change = (n: number, from: number, to: number | undefined) => ({ row: idOf(n), column: N, from: { Number: from }, to: to === undefined ? undefined : { Number: to } });

test("a long list comes page by page", async () => {
  const s = new Server(25);
  const l = s.table().list({ sort: [] }, 10);
  l.loadMore();
  l.loadMore();
  await quiet();
  assert.equal(l.state.rows.length, 10);
  assert.equal(l.state.more, true);
  for (let i = 0; i < 4; i++) l.loadMore(), await quiet();
  assert.deepEqual(numbers(l), Array.from({ length: 25 }, (_, i) => i));
  assert.equal(l.state.more, false);
  assert.equal(s.reads, 3);
});
test("news only read what is seen, and nothing is there twice or missing", async () => {
  const s = new Server(40);
  const t = s.table();
  const l = t.list({ sort: [] }, 10);
  for (let i = 0; i < 4; i++) l.loadMore(), await quiet();
  l.see([idOf(12)]);
  s.reads = 0;
  // Two new rows on the second page, so its last ones belong to the third.
  const [a, b] = spread(s.rows.get(idOf(11))!.place, s.rows.get(idOf(12))!.place, 2);
  s.rows.set("Ra", s.row("Ra", a!, 100)), s.rows.set("Rb", s.row("Rb", b!, 101));
  t.news(), t.news();
  await quiet();
  assert.equal(s.reads, 1);
  l.see([idOf(12), idOf(20)]);
  await quiet();
  l.see([idOf(30)]);
  await quiet();
  // Two rows went on to a page that is not here yet.
  assert.equal(l.state.more, true);
  l.loadMore();
  await quiet();
  assert.deepEqual(numbers(l), [...Array.from({ length: 12 }, (_, i) => i), 100, 101, ...Array.from({ length: 28 }, (_, i) => i + 12)]);
  // Everything is gone.
  s.rows.clear();
  t.news();
  await quiet();
  l.see([]);
  await quiet();
  assert.equal(l.state.rows.length <= 40, true);
});
test("by chance: after all news the list is that of the server", async () => {
  let seed = 7;
  const roll = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
  for (let round = 0; round < 60; round++) {
    const s = new Server(10 + roll(40));
    const t = s.table();
    s.delay = () => roll(3);
    const l = t.list({ sort: roll(2) ? [{ column: N, down: false }] : [] }, 1 + roll(12));
    for (let step = 0; step < 25; step++) {
      const ids = [...s.rows.keys()];
      const some = ids[roll(Math.max(1, ids.length))];
      const what = roll(5);
      if (what === 0) l.loadMore();
      else if (what === 1 && some) s.rows.delete(some), t.news();
      else if (what === 2 && some) s.set(some, { Number: roll(60) }), t.news();
      else if (what === 3) (([id, place]: [string, string]) => s.rows.set(id, s.row(id, place, roll(60))))([newId() as string, "a" + roll(9) + (1 + roll(9))]), t.news();
      else if (some && s.rows.get(some)) void t.save([{ row: some, column: N, from: s.rows.get(some)!.cells[N], to: { Number: roll(60) } }]);
      if (roll(2)) await wait(1);
    }
    await t.flush();
    t.news();
    await quiet();
    for (let i = 0; i < 400 && (i < 5 || l.state.more); i++) l.loadMore(), await wait(1);
    await quiet();
    const other = s.table().list({ sort: l.o.asked.sort }, 200);
    other.loadMore();
    await quiet();
    assert.deepEqual(l.state.rows.map((r) => r.id), other.state.rows.map((r) => r.id), `round ${round}`);
    assert.deepEqual(numbers(l), numbers(other), `round ${round}`);
  }
});
test("a change is seen at once, and stays when a list that is older arrives", async () => {
  const s = new Server(5);
  const t = s.table();
  const l = t.list({ sort: [] });
  l.loadMore();
  await quiet();
  const saved = t.save([change(1, 1, 50)]);
  assert.deepEqual(t.shown(l.state.rows[1]!).cells[N], { Number: 50 });
  assert.equal(t.hasUnsaved(), true);
  assert.equal(await saved, true);
  assert.equal(t.hasUnsaved(), false);
  assert.deepEqual(numbers(l), [0, 50, 2, 3, 4]);
  assert.equal(s.number(idOf(1)), 50);
  // The list was read before the change, but arrives after it.
  let answered = () => {};
  const late = new Promise<void>((ok) => (answered = ok));
  s.delay = () => 0;
  s.between = () => (s.between = undefined, void t.save([change(1, 50, 60)]).then(answered));
  t.news();
  await late;
  await quiet();
  assert.deepEqual(numbers(l), [0, 60, 2, 3, 4]);
});
test("two people in the same cell: the user chooses", async () => {
  const s = new Server(3);
  const t = s.table();
  const l = t.list({ sort: [] });
  l.loadMore();
  await quiet();
  s.set(idOf(0), { Number: 70 });
  // The other cell, which nobody else has touched, is saved all the same.
  assert.equal(await t.save([change(0, 0, 7), change(1, 1, 8)]), true);
  assert.deepEqual(t.state.conflicts, [{ row: idOf(0), column: N, mine: { Number: 7 }, theirs: { Number: 70 } }]);
  assert.deepEqual([s.number(idOf(0)), s.number(idOf(1))], [70, 8]);
  assert.deepEqual(t.shown(l.state.rows[0]!).cells[N], { Number: 7 });
  assert.equal(t.hasUnsaved(), true);
  t.answer(t.state.conflicts[0]!, "mine");
  await quiet();
  assert.equal(s.number(idOf(0)), 7);
  assert.equal(t.hasUnsaved(), false);

  s.set(idOf(1));
  await t.save([change(1, 8, 9)]);
  assert.deepEqual(t.state.conflicts, [{ row: idOf(1), column: N, mine: { Number: 9 }, theirs: undefined }]);
  t.answer(t.state.conflicts[0]!, "theirs");
  assert.equal(t.shown(l.state.rows[1]!).cells[N], undefined);
  assert.equal(s.number(idOf(1)), undefined);
  // Writing the cell anew is an answer, too.
  s.set(idOf(2), { Number: 40 });
  await t.save([change(2, 2, 3)]);
  await t.save([change(2, 3, 4)]);
  assert.deepEqual([t.state.conflicts.length, s.number(idOf(2))], [0, 4]);
  // The same idea is no conflict.
  s.set(idOf(2), { Number: 5 });
  assert.equal(await t.save([change(2, 4, 5)]), true);
  assert.equal(t.state.conflicts.length, 0);
});
test("a row that was deleted meanwhile does not stop the others", async () => {
  const s = new Server(3);
  const t = s.table();
  s.rows.delete(idOf(0));
  await t.save([change(0, 0, 7), change(1, 1, 8)]);
  assert.equal(s.number(idOf(1)), 8);
  assert.equal(t.said.length, 1);
  assert.equal(t.hasUnsaved(), false);
});
test("without a connection everything waits, in its order", async () => {
  const s = new Server(3);
  const t = s.table();
  s.cut = true;
  const all = [t.save([change(0, 0, 1)]), t.save([change(0, 1, 2)]), t.save([change(0, 2, 3)])];
  await quiet();
  assert.equal(t.state.waiting, true);
  assert.equal(await t.flush(), false);
  s.cut = false;
  t.tryNow();
  assert.deepEqual(await Promise.all(all), [true, true, true]);
  assert.equal(s.number(idOf(0)), 3);
  assert.equal(await t.flush(), true);
});
test("what the server refuses is taken back, and the user is told", async () => {
  const s = new Server(3);
  const t = s.table();
  const l = t.list({ sort: [] });
  l.loadMore();
  await quiet();
  s.refuse = "Too large.";
  assert.equal(await t.save([change(0, 0, 1)]), false);
  assert.deepEqual(t.shown(l.state.rows[0]!).cells[N], { Number: 0 });
  assert.deepEqual(t.said, ["Not saved: Too large."]);
});
test("a row that does not fit any more stays until the user goes on", async () => {
  const s = new Server(6);
  const t = s.table();
  const l = t.list({ sort: [{ column: N, down: false }] });
  l.loadMore();
  await quiet();
  l.hold(idOf(1));
  await t.save([change(1, 1, 99)]);
  t.news();
  await quiet();
  assert.deepEqual(numbers(l), [0, 99, 2, 3, 4, 5]);
  // Others come before it, and it keeps its neighbour.
  s.set(idOf(5), { Number: -1 });
  l.hold(idOf(2));
  t.news();
  await quiet();
  assert.deepEqual(numbers(l), [-1, 0, 2, 3, 4, 99]);
  // A new row is there before the server has it, at its place.
  const id = "Rnew";
  const row = s.row(id, "a0", 1000);
  l.insert(row, idOf(0));
  assert.equal(numbers(l)[numbers(l).indexOf(0) + 1], 1000);
  assert.equal(await t.add([{ id, place: "z" + "0".repeat(26) + "1", cells: row.cells, from: null, template: false }]), true);
  l.hold(undefined);
  await quiet();
  assert.equal(numbers(l).at(-1), 1000);
});
test("new rows and changes go together, and wait if the server has too much to do", async () => {
  const s = new Server(3);
  const t = s.table();
  s.limited = 2;
  const calls = s.calls;
  const rows = Array.from({ length: 300 }, (_, i) => ({ id: idOf(1000 + i), place: "z" + String(i).padStart(4, "0") + "V", cells: { [N]: { Number: i } }, from: null, template: false }));
  assert.equal(await t.add(rows, [change(0, 0, 7)]), true);
  assert.equal(s.rows.size, 303);
  assert.equal(s.number(idOf(0)), 7);
  // Two were refused, one took all.
  assert.equal(s.calls - calls, 3);
  // More than the server takes at once.
  const many = Array.from({ length: 1200 }, (_, i) => ({ ...rows[0]!, id: idOf(5000 + i) }));
  assert.equal(await t.add(many, [change(0, 7, 8)]), true);
  assert.equal(s.rows.size, 1503);
  assert.equal(s.number(idOf(0)), 8);
});
test("over 500 rows are saved in parts", async () => {
  const s = new Server(700);
  const t = s.table();
  assert.equal(await t.save(Array.from({ length: 700 }, (_, i) => change(i, i, i + 1))), true);
  assert.equal([...s.rows.values()].every((r) => (r.cells[N] as { Number: number }).Number === Number(r.id.slice(1)) + 1), true);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Graph, Rules, Saved } from "../api/kinetic.ts";
import { Draft, type Content } from "./draft.ts";

const graph = (name: string) => ({ name }) as unknown as Graph;
const rules = {} as Rules;
function server() {
  const s = { revision: 1, saved: [] as string[], fail: undefined as string | undefined, wait: undefined as Promise<void> | undefined, open: 0, most: 0 };
  const saver = {
    async save(c: Content, revision: number): Promise<Saved> {
      s.most = Math.max(s.most, ++s.open);
      await s.wait;
      s.open--;
      if (s.fail) throw new Error(s.fail);
      if (revision !== s.revision) throw new Error("kinetic.changed_meanwhile");
      s.saved.push((c.graph as unknown as { name: string }).name);
      return { revision: ++s.revision, problems: [] };
    },
    codeOf: (e: unknown) => (e as Error).message,
    messageOf: (e: unknown) => (e as Error).message,
  };
  return { s, d: new Draft(saver, { graph: graph("0"), rules }, 1, [], 5) };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("saves by itself, one after the other, and the last one wins", async () => {
  const { s, d } = server();
  let go = () => {};
  s.wait = new Promise((r) => (go = r));
  d.change({ graph: graph("1") });
  await pause(20);
  assert.equal(d.now().state, "saving");
  d.change({ graph: graph("2") });
  d.change({ graph: graph("3") });
  await pause(20);
  go();
  await d.flush();
  assert.deepEqual([s.saved, s.most, d.now().state, d.unsaved], [["1", "3"], 1, "saved", false]);
});
test("undo and redo, with typing as one step", async () => {
  const { s, d } = server();
  d.change({ graph: graph("a") }, "name", 0);
  d.change({ graph: graph("ab") }, "name", 100);
  d.change({ graph: graph("abc") }, "name", 200);
  d.change({ graph: graph("x") }, "other", 300);
  const name = () => (d.now().graph as unknown as { name: string }).name;
  d.undo();
  assert.equal(name(), "abc");
  d.undo();
  assert.deepEqual([name(), d.now().canUndo, d.now().canRedo], ["0", false, true]);
  d.redo();
  await d.flush();
  assert.deepEqual([name(), s.saved], ["abc", ["abc"]]);
});
test("somebody else was faster", async () => {
  const { s, d } = server();
  s.revision = 5;
  d.change({ graph: graph("mine") });
  await d.flush();
  assert.deepEqual([d.now().state, s.saved, d.unsaved], ["conflict", [], true]);
  d.change({ graph: graph("mine 2") });
  await pause(20);
  assert.equal(d.now().state, "conflict");
  await d.keepMine(5);
  assert.deepEqual([d.now().state, s.saved], ["saved", ["mine 2"]]);
});
test("without a connection it is kept, and saved later", async () => {
  const { s, d } = server();
  s.fail = "offline";
  d.change({ graph: graph("1") });
  await d.flush();
  assert.deepEqual([d.now().state, d.unsaved], ["offline", true]);
  s.fail = undefined;
  await d.close();
  assert.deepEqual([s.saved, d.unsaved], [["1"], false]);
});
test("problems are looked at again without a change", async () => {
  const d = new Draft({ save: async () => ({ revision: 2, problems: [] }), codeOf: () => undefined, messageOf: String }, { graph: {} as never, rules: {} as never }, 1, [{ text: "old" }] as never);
  d.check(2, []);
  assert.equal(d.now().problems.length, 1);
  d.check(1, []);
  assert.equal(d.now().problems.length, 0);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Does, Graph } from "../api/kinetic.ts";
import { addStep, addTrigger, around, before, changeStep, connect, EMPTY, freeName, remove, renameIn, stepOf, whyNot } from "./graph.ts";

const set = (values: unknown = {}): Does => ({ kind: "set", values }) as Does;
const loop: Does = { kind: "for_each", list: "{{ trigger }}", at_once: 1, result: null } as Does;
/** start -> a -> b, and a loop behind b with `inner`. */
function example() {
  let { graph: g, id: start } = addTrigger(EMPTY, { kind: "call", input: null } as never);
  const ids: Record<string, string> = { start };
  const add = (name: string, does: Does, from: string, more = {}) => ({ graph: g, id: ids[name] } = addStep(g, does, name, { after: { from: ids[from]!, way: null }, ...more }));
  add("a", set(), "start");
  add("b", set("{{ steps.a.x }}"), "a");
  add("each", loop, "b");
  ({ graph: g, id: ids["inner"] } = addStep(g, set("{{ steps.a.x }} {{ entry }}"), "inner", { inside: ids["each"]!, x: 0, y: 0 }));
  return { g, ids };
}
const line = (g: Graph, from: string, to: string) => g.lines.some((l) => l.from === from && l.to === to);

test("steps are put in their place", () => {
  const { g, ids } = example();
  assert.ok(line(g, ids["start"]!, ids["a"]!) && line(g, ids["b"]!, ids["each"]!));
  const { graph, id } = addStep(g, set(), "a", { on: g.lines.find((l) => l.to === ids["b"])! });
  assert.equal(stepOf(graph, id)!.name, "a_2");
  assert.ok(line(graph, ids["a"]!, id) && line(graph, id, ids["b"]!) && !line(graph, ids["a"]!, ids["b"]!));
  // The ones behind made room, and nothing lies on top of another.
  const places = graph.steps.filter((s) => !s.inside).map((s) => `${s.x}/${s.y}`);
  assert.equal(new Set(places).size, places.length);
  assert.deepEqual(before(g, ids["inner"]!), [ids["b"], ids["a"], ids["start"]]);
  assert.deepEqual(around(g, ids["inner"]!).map((s) => s.name), ["each"]);
});
test("what is not possible", () => {
  const { g, ids } = example();
  assert.match(whyNot(g, { from: ids["b"]!, way: null, to: ids["a"]! })!, /circle/);
  assert.match(whyNot(g, { from: ids["a"]!, way: null, to: ids["inner"]! })!, /loop/);
  assert.match(whyNot(g, { from: ids["a"]!, way: null, to: ids["start"]! })!, /circle|trigger/);
  assert.equal(connect(g, { from: ids["b"]!, way: null, to: ids["a"]! }), g);
  assert.equal(whyNot(g, { from: ids["a"]!, way: null, to: ids["each"]! }), undefined);
});
test("deleting joins what was around it, and takes a loop as a whole", () => {
  const { g, ids } = example();
  assert.ok(line(remove(g, [ids["b"]!]), ids["a"]!, ids["each"]!));
  assert.deepEqual(remove(g, [ids["each"]!]).steps.map((s) => s.name), ["a", "b"]);
});
test("a new name is known everywhere, and lines keep their ways", () => {
  const { g, ids } = example();
  const r = changeStep(g, ids["a"]!, { name: "all tickets" });
  assert.equal(stepOf(r, ids["a"]!)!.name, "all_tickets");
  assert.equal((stepOf(r, ids["inner"]!)!.does as { values: string }).values, "{{ steps.all_tickets.x }} {{ entry }}");
  assert.equal(freeName(g, "7 days"), "_7_days");
  assert.deepEqual(renameIn({ code: "steps.a", x: ["{{ steps['a'] }}", "{{ steps.ab }}", "I took steps.a today"] }, "a", "c"), { code: "steps.a", x: ['{{ steps["c"] }}', "{{ steps.ab }}", "I took steps.a today"] });

  let s = changeStep(g, ids["b"]!, { does: { kind: "switch", cases: [{ name: "one", test: "" }, { name: "two", test: "" }] } as Does });
  // The usual way does not exist any more.
  assert.ok(!line(s, ids["b"]!, ids["each"]!));
  s = connect(s, { from: ids["b"]!, way: "two", to: ids["each"]! });
  s = changeStep(s, ids["b"]!, { does: { kind: "switch", cases: [{ name: "one", test: "" }, { name: "three", test: "" }] } as Does });
  assert.equal(s.lines.find((l) => l.from === ids["b"])!.way, "three");
  s = changeStep(s, ids["b"]!, { does: { kind: "switch", cases: [{ name: "one", test: "" }] } as Does });
  assert.ok(!line(s, ids["b"]!, ids["each"]!));
});

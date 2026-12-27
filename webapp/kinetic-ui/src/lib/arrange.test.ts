import assert from "node:assert/strict";
import { test } from "node:test";
import type { Does } from "../api/kinetic.ts";
import { copied, pasted, tidy } from "./arrange.ts";
import { addStep, addTrigger, EMPTY, stepOf } from "./graph.ts";

const set = (values: unknown = {}): Does => ({ kind: "set", values }) as Does;
function example() {
  let { graph: g, id: start } = addTrigger(EMPTY, { kind: "call", input: null } as never);
  const ids: Record<string, string> = { start };
  const add = (name: string, does: Does, from?: string, more = {}) => ({ graph: g, id: ids[name] } = addStep(g, does, name, { ...(from ? { after: { from: ids[from]!, way: null } } : {}), x: 0, y: 0, ...more }));
  add("a", set({ v: "{{ trigger.v }}" }), "start");
  add("each", { kind: "for_each", list: "{{ steps.a.v }}", at_once: 1, result: null } as Does, "a");
  add("one", set({ v: "{{ steps.a.v }}" }), undefined, { inside: ids["each"] });
  add("two", set({ v: "{{ steps.one.v }}" }), "one", { inside: ids["each"] });
  add("b", set({ v: "{{ steps.each }}" }), "each");
  add("c", set(), "a");
  return { g, ids };
}
test("copied steps get new names, also in each other", () => {
  const { g, ids } = example();
  const text = copied(g, [ids["a"]!, ids["each"]!])!;
  const { graph, ids: made } = pasted(g, text, { x: 500, y: 600 })!;
  assert.equal(made.length, 4);
  const now = made.map((id) => stepOf(graph, id)!);
  assert.deepEqual(now.map((s) => s.name), ["a_2", "each_2", "one_2", "two_2"]);
  assert.equal(now[2]!.inside, made[1]);
  assert.deepEqual(now.map((s) => (s.does as { values?: { v: string }; list?: string }).values?.v ?? (s.does as { list: string }).list), ["{{ trigger.v }}", "{{ steps.a_2.v }}", "{{ steps.a_2.v }}", "{{ steps.one_2.v }}"]);
  assert.equal(graph.lines.length, g.lines.length + 2);
  // What was there is as it was.
  assert.deepEqual(graph.steps.slice(0, g.steps.length), g.steps);
  // In another workflow the names are free.
  assert.deepEqual(pasted(EMPTY, text)!.graph.steps.map((s) => s.name), ["a", "each", "one", "two"]);
  for (const wrong of ["", "hello", "{}", "[1]", '{"kinetic":"steps","steps":[]}', '{"kinetic":"steps","steps":[{}],"lines":[]}']) assert.equal(pasted(g, wrong), undefined);
  assert.equal(copied(g, [ids["start"]!]), undefined);
});
test("in order, nothing covers anything", () => {
  const { g, ids } = example();
  const t = tidy(g);
  const at = (n: string) => t.steps.find((s) => s.id === ids[n]) ?? t.triggers.find((s) => s.id === ids[n])!;
  assert.ok(at("start").x < at("a").x && at("a").x < at("each").x && at("each").x < at("b").x && at("one").x < at("two").x);
  // In the frame of the loop, and the frame ends before the next step.
  assert.ok(at("one").x > at("each").x && at("one").y > at("each").y + 60 && at("two").x + 240 < at("b").x);
  const outer = ["start", "a", "each", "b", "c"].map(at);
  for (const p of outer) for (const q of outer) assert.ok(p === q || p.x !== q.x || Math.abs(p.y - q.y) >= 100);
  assert.deepEqual(tidy(t), t);
  assert.deepEqual(tidy(EMPTY), EMPTY);
});

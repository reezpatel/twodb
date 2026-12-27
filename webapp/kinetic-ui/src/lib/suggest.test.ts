import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogInfo, Does } from "../api/kinetic.ts";
import { addStep, addTrigger, EMPTY } from "./graph.ts";
import { fromSchema, fromValue, suggestionsFor } from "./suggest.ts";

test("paths of values and of schemas", () => {
  assert.deepEqual(fromValue("trigger", { a: [{ "odd key": 1 }], n: null }).map((s) => [s.path, s.kind]), [["trigger", "fields"], ["trigger.a", "list"], ["trigger.a[0]", "fields"], ['trigger.a[0]["odd key"]', "number"], ["trigger.n", "nothing"]]);
  assert.deepEqual(fromSchema("x", { type: "object", properties: { a: { anyOf: [{ type: "null" }, { type: "array", items: { type: "string" } }] } } }).map((s) => [s.path, s.kind]), [["x", "fields"], ["x.a", "list"], ["x.a[0]", "text"]]);
  assert.ok(fromValue("x", Array.from({ length: 5000 }, (_, i) => i)).length < 5);
  assert.ok(fromValue("x", Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, i]))).length <= 401);
});
test("only what is done before a step", () => {
  const c = { events: [], actions: [] } as unknown as CatalogInfo;
  const does = { kind: "set", values: {} } as Does;
  const a = addTrigger(EMPTY, { kind: "call", input: null } as never);
  const b = addStep(a.graph, does, "first", { after: { from: a.id, way: null } });
  const d = addStep(b.graph, does, "second", { after: { from: b.id, way: null } });
  const paths = (id: string, values = {}) => suggestionsFor(d.graph, id, c, values).map((s) => s.path);
  assert.deepEqual(paths(b.id).slice(0, 1), ["trigger"]);
  assert.ok(!paths(b.id).some((p) => p.startsWith("steps.")));
  assert.deepEqual(paths(d.id, { [b.id]: { x: 1 } }).slice(0, 3), ["steps.first", "steps.first.x", "trigger"]);
});

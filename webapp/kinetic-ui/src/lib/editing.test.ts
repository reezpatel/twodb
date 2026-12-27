import assert from "node:assert/strict";
import { test } from "node:test";
import type { Does, Rules } from "../api/kinetic.ts";
import { readCron, saysCron, writeCron } from "./cron.ts";
import { changesOf } from "./diff.ts";
import { readFields, writeFields } from "./fields.ts";
import { addStep, addTrigger, applyMoves, changeStep, EMPTY, stepOf } from "./graph.ts";

test("schedules are read and written", () => {
  for (const c of ["* * * * *", "*/15 * * * *", "5 * * * *", "30 9 * * *", "0 8 * * 1,2,5", "15 7 31 * *"]) assert.equal(writeCron(readCron(c)!), c);
  assert.deepEqual(readCron("0 9 * * 1-5"), { every: "week", time: "09:00", days: [1, 2, 3, 4, 5] });
  assert.deepEqual(readCron("0 9 * * 7"), { every: "week", time: "09:00", days: [0] });
  assert.equal(saysCron("0 9 * * 1-5"), "Working days at 09:00");
  for (const c of ["*/7 * * * *", "0 9 1 1 *", "0 9 1 * 1", "0 9,10 * * *", "0 9 * * MON", "", "61 * * * *", "0 0 9 * * *"]) assert.equal(readCron(c), undefined, c);
});
test("fields are a JSON Schema and back", () => {
  const all = [
    { name: "a", kind: "string" as const, about: "x", needed: true, options: [] },
    { name: "b", kind: "enum" as const, about: "", needed: false, options: ["one", "two"] },
    { name: "c", kind: "texts" as const, about: "", needed: true, options: [] },
    { name: "d", kind: "any" as const, about: "", needed: false, options: [] },
  ];
  assert.deepEqual(readFields(writeFields(all)), all);
  assert.deepEqual(readFields(null), []);
  assert.equal(writeFields([]), null);
  for (const s of [{ type: "array" }, { type: "object", properties: { a: { type: "string", minLength: 2 } } }, { type: "object", properties: { a: { type: "object", properties: {} } } }, { anyOf: [] }]) assert.equal(readFields(s), undefined);
});
test("what publishing changes", () => {
  const rules = { at_once: 1, keep: 30 } as unknown as Rules;
  const set = (values: unknown): Does => ({ kind: "set", values }) as Does;
  let { graph: g, id: t } = addTrigger(EMPTY, { kind: "call", input: null } as never);
  let a: string, b: string;
  ({ graph: g, id: a } = addStep(g, set({ x: 1, y: 2 }), "a", { after: { from: t, way: null } }));
  ({ graph: g, id: b } = addStep(g, set({}), "b", { after: { from: a, way: null } }));
  const name = () => "Start";
  assert.equal(changesOf(undefined, { graph: g, rules }, name).length, 3);
  const moved = applyMoves(changeStep(g, a, { does: set({ y: 2, x: 1 }) }), [{ id: b, x: 999, y: 5 }]);
  assert.equal(stepOf(moved, b)!.x, 999);
  assert.deepEqual(changesOf({ graph: g, rules }, { graph: moved, rules }, name), []);
  const other = changeStep(g, a, { does: set({ x: 2 }), tries: 3 });
  assert.deepEqual(changesOf({ graph: g, rules }, { graph: { ...other, lines: other.lines.slice(0, 1) }, rules: { ...rules, keep: 7 } }, name), [
    { what: "changed", name: "a", about: "values, tries" },
    { what: "changed", name: "Order of the steps" },
    { what: "changed", name: "Settings", about: "keep" },
  ]);
});

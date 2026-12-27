import assert from "node:assert/strict";
import { test } from "node:test";
import { entriesOf, errorsAt, fieldOf, fits, getAt, nameOf, numberFrom, renamed, resolved, setAt, startOf, startOfCase, startOfItem, type JsonSchema } from "./schema.ts";

const root: JsonSchema = {
  $defs: {
    Priority: { oneOf: [{ description: "Now", type: "string", const: "high" }, { type: "string", enum: ["low", "very_low"] }] },
    Person: { type: "object", description: "Somebody", properties: { name: { type: "string" }, boss: { anyOf: [{ $ref: "#/$defs/Person" }, { type: "null" }] } }, required: ["name"] },
    Until: {
      oneOf: [
        { type: "object", properties: { kind: { type: "string", const: "seconds" }, seconds: { type: "string" }, note: { type: "string" } }, required: ["kind", "seconds"] },
        { type: "object", description: "A moment", properties: { kind: { type: "string", const: "time" }, at: { type: "string" }, note: { type: "string" } }, required: ["kind", "at"] },
        { $ref: "#/$defs/Person", type: "object", properties: { kind: { type: "string", const: "person" } }, required: ["kind"] },
      ],
    },
    Circle: { $ref: "#/$defs/Circle" },
  },
};
const kind = (s: JsonSchema | boolean) => fieldOf(s, root).control.kind;

test("references", () => {
  assert.equal(resolved({ $ref: "#/$defs/Person", description: "Who" }, root).description, "Who");
  assert.deepEqual(resolved({ allOf: [{ $ref: "#/$defs/Person" }], properties: { age: {} }, required: ["age"] }, root).required, ["name", "age"]);
  assert.deepEqual(resolved({ $ref: "#/$defs/Circle" }, root), {});
  assert.deepEqual(resolved({ $ref: "#/$defs/None" }, root), {});
});
test("the control for each kind", () => {
  assert.equal(kind({ type: "string" }), "text");
  assert.equal(kind({ type: "string", format: "date-time" }), "text");
  assert.deepEqual(fieldOf({ type: "integer", minimum: 0 }, root).control, { kind: "number", whole: true, least: 0, most: undefined });
  assert.equal(kind({ type: "boolean" }), "yesno");
  assert.equal(kind({ type: "array", items: { type: "string" } }), "list");
  assert.equal(kind({ type: "array", items: true }), "list");
  assert.equal(kind({ type: "object", additionalProperties: { type: "string" } }), "map");
  assert.equal(kind({ type: "object", additionalProperties: true }), "map");
  assert.equal(kind({ type: "object" }), "json");
  assert.equal(kind({ $ref: "#/$defs/Person" }), "object");
  assert.deepEqual(fieldOf(true, root).control, { kind: "json", texts: true });
  assert.deepEqual(fieldOf({ anyOf: [{ type: "string" }, { type: "integer" }] }, root).control, { kind: "json", texts: true });
  assert.deepEqual(fieldOf({ type: ["integer", "boolean"] }, root).control, { kind: "json", texts: false });
});
test("optional ones", () => {
  const f = fieldOf({ anyOf: [{ $ref: "#/$defs/Person" }, { type: "null" }], description: "Who does it" }, root);
  assert.equal(f.empty, true);
  assert.equal(f.control.kind, "object");
  assert.equal(f.schema.description, "Who does it");
  assert.deepEqual([fieldOf({ type: ["string", "null"] }, root)].map((x) => [x.empty, x.control.kind]), [[true, "text"]]);
  const pick = fieldOf({ type: ["string", "null"], enum: ["a", null] }, root);
  assert.deepEqual([pick.empty, pick.control], [true, { kind: "pick", options: [{ value: "a", name: "A", about: undefined }] }]);
  const twice = fieldOf({ anyOf: [{ anyOf: [{ $ref: "#/$defs/Priority" }, { type: "null" }] }, { type: "null" }] }, root);
  assert.deepEqual([twice.empty, twice.control.kind], [true, "pick"]);
});
test("lists of values", () => {
  const c = fieldOf({ $ref: "#/$defs/Priority" }, root).control;
  assert.ok(c.kind === "pick");
  assert.deepEqual(c.options, [{ value: "high", name: "High", about: "Now" }, { value: "low", name: "Low", about: undefined }, { value: "very_low", name: "Very low", about: undefined }]);
});
test("cases with a tag", () => {
  const c = fieldOf({ $ref: "#/$defs/Until" }, root).control;
  assert.ok(c.kind === "cases");
  assert.deepEqual([c.tag, c.cases.map((x) => [x.value, entriesOf(x.schema).map((e) => e.key)])], ["kind", [["seconds", ["seconds", "note"]], ["time", ["at", "note"]], ["person", ["name", "boss"]]]]);
  assert.deepEqual(startOfCase(c, c.cases[1]!, { kind: "seconds", seconds: "5", note: "x", odd: 1 }, root), { kind: "time", at: "", note: "x", odd: 1 });
  // Without a tag in all of them.
  assert.equal(kind({ oneOf: [{ type: "object", properties: { A: {} } }, { type: "object", properties: { B: {} } }] }), "json");
});
test("what a new one begins with", () => {
  assert.deepEqual(startOf({ $ref: "#/$defs/Person" }, root), { name: "" });
  assert.deepEqual(startOf({ type: "integer", default: 3 }, root), 3);
  assert.equal(startOf({ type: "boolean" }, root), false);
  assert.equal(startOf({ type: "integer" }, root), undefined);
  assert.deepEqual([startOfItem({}, root), startOfItem({ type: "integer" }, root)], ["", null]);
  assert.equal(startOf({ type: ["string", "null"] }, root), null);
  const endless: JsonSchema = { type: "object", properties: { a: { $ref: "#" } }, required: ["a"] };
  assert.ok(startOf(endless, endless));
});
test("reading and writing by path", () => {
  const v = { a: { odd: 1, list: [1, 2, 3] }, z: 1 };
  assert.equal(getAt(v, ["a", "list", 1]), 2);
  assert.equal(getAt(v, ["a", "none", 1]), undefined);
  assert.equal(getAt(v, ["toString"]), undefined);
  assert.deepEqual(setAt(v, ["a", "list", 1], undefined), { a: { odd: 1, list: [1, 3] }, z: 1 });
  assert.equal(JSON.stringify(setAt(v, ["a", "odd"], 5)), '{"a":{"odd":5,"list":[1,2,3]},"z":1}');
  assert.deepEqual(setAt(undefined, ["x", "y"], 1), { x: { y: 1 } });
  assert.deepEqual(setAt({ x: 1, y: 2 }, ["x"], undefined), { y: 2 });
  assert.deepEqual(v.a.list, [1, 2, 3]);
  assert.equal(JSON.stringify(renamed({ a: 1, b: 2 }, "a", "c")), '{"c":1,"b":2}');
  assert.equal(renamed({ a: 1, b: 2 }, "a", "b"), undefined);
});
test("numbers, names and errors", () => {
  const whole = { whole: true, least: 1, most: 9 };
  assert.deepEqual(["5", " 5.0 ", "1.5", "x", "", "0", "10", "9007199254740993"].map((t) => numberFrom(t, whole)), [5, 5, "Only whole numbers.", "This is not a number.", "This is not a number.", "At least 1.", "At most 9.", "This number is too large."]);
  assert.deepEqual(["add_labels", "atOnce", "x"].map(nameOf), ["Add labels", "At once", "X"]);
  const errors = [{ path: "input.a", text: "1" }, { path: "input.a.0", text: "2" }, { path: "input.ab", text: "3" }];
  assert.deepEqual(errorsAt(errors, "input.a", false).map((e) => e.text), ["1"]);
  assert.deepEqual(errorsAt(errors, "input.a", true).map((e) => e.text), ["1", "2"]);
});
test("what a control can show", () => {
  const can = (s: JsonSchema, v: unknown) => fits(fieldOf(s, root).control, v);
  assert.deepEqual([can({ type: "integer" }, "5"), can({ type: "integer" }, "{{ n }}"), can({ type: "integer" }, undefined)], [true, false, true]);
  assert.deepEqual([can({ $ref: "#/$defs/Priority" }, "low"), can({ $ref: "#/$defs/Priority" }, "gone")], [true, false]);
  assert.deepEqual([can({ type: "array", items: {} }, "a, b"), can({ $ref: "#/$defs/Person" }, []), can({ $ref: "#/$defs/Person" }, {})], [false, false, true]);
});

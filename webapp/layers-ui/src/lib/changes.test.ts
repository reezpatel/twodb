import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChangeInfo } from "../api/layers.ts";
import { day, groups, said, summary } from "./changes.ts";

let n = 0;
const change = (more: Partial<ChangeInfo>): ChangeInfo => ({ id: `c${++n}` as ChangeInfo["id"], key: "flow", title: "Flow", what: "Changed", added: 0, changed: 1, removed: 0, request: "", label: "", by: "u" as ChangeInfo["by"], agent: "Claude Code", at: n, undone: false, next: false, ...more });

test("changes of one request are one", () => {
  const all = [change({ key: "b", request: "r", next: true }), change({ request: "r", next: true, label: "Rename" }), change({ request: "r" }), change({})];
  const g = groups(all);
  assert.deepEqual(g.map((x) => [x.changes.length, x.can, x.label]), [[3, "undo", "Rename"], [1, undefined, ""]]);
});
test("a request is only undone if every diagram is free", () => {
  assert.equal(groups([change({ key: "b", request: "r" }), change({ request: "r", next: true })])[0]!.can, undefined);
  assert.equal(groups([change({ undone: true, next: true })])[0]!.can, "redo");
});
test("in words", () => {
  assert.equal(said(change({ added: 1, changed: 2 })), "Flow: 1 new part, 2 changed");
  assert.equal(said(change({ changed: 0, title: "" })), "flow: title or text");
  assert.equal(summary([change({}), change({ title: "Sequence" })]), "Claude Code changed 2 diagrams");
  assert.equal(summary([change({ what: "Created", agent: "" })]), "An agent drew \u201cFlow\u201d");
});

test("a change stands under its day", () => {
  const now = new Date(2026, 11, 30, 10, 0).getTime();
  assert.equal(day(new Date(2026, 11, 30, 0, 0).getTime(), now), "Today");
  assert.equal(day(new Date(2026, 11, 29, 23, 59).getTime(), now), "Yesterday");
  assert.equal(day(new Date(2026, 11, 29, 0, 0).getTime(), now), "Yesterday");
  assert.equal(day(new Date(2026, 11, 28, 23, 59).getTime(), now), "Earlier");
});

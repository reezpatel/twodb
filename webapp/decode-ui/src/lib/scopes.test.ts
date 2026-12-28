import assert from "node:assert/strict";
import test from "node:test";
import type { Scope } from "../api/decode.ts";
import { keyOf, titlesOf, used } from "./scopes.ts";

test("titles of places, also of those that are gone", () => {
  const shared = {
    folders: [{ space: "s", folder: { id: "f1", name: "twodb", path: "/x/twodb", worker_id: "w1" } }],
    workers: [{ id: "w1", name: "divine" }],
    agents: [{ id: "a", name: "kinetic/1", title: "Mail" }],
    subagents: [{ id: "b1", name: "tester" }],
  } as never;
  const t = titlesOf(shared, [{ id: "s", name: "Work" }] as never);
  const all = [{ kind: "space", id: "s" }, { kind: "folder", id: "f1" }, { kind: "agent", name: "kinetic/1" }, { kind: "subagent", id: "b1" }] as Scope[];
  assert.deepEqual(all.map(t.title), ["Work", "twodb, divine", "Mail", "tester"]);
  assert.deepEqual(all.map(t.about), [undefined, "/x/twodb", "Kinetic", undefined]);
  assert.deepEqual(all.map((s) => t.scope(keyOf(s))), all);
  const gone = [{ kind: "space", id: "x" }, { kind: "folder", id: "x" }, { kind: "agent", name: "kinetic/x" }, { kind: "subagent", id: "x" }] as Scope[];
  assert.deepEqual(gone.map(t.title), ["A deleted space", "Another folder", "A deleted agent", "A deleted sub-agent"]);
  assert.deepEqual(used([{ scopes: null }, { scopes: all.slice(0, 2) }, { scopes: all.slice(1, 3) }]), all.slice(0, 3));
});

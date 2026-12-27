import assert from "node:assert/strict";
import { test } from "node:test";
import { duration, groupRounds, pathTo, together, type StepBranch, type StepListItem } from "./rounds.ts";

const text = (all: StepBranch[]): string => all.map((b) => (b.kind === "round" ? `#${b.round}` : b.item.name) + (b.below.length ? `(${text(b.below)})` : "")).join(" ");
const item = (id: string, step: string, round: string, inside?: string, more: Partial<StepListItem> = {}): StepListItem => ({ id, step, name: step, round, inside, ...more });

test("rounds are below their loop, by number", () => {
  const items = [item("1", "a", ""), item("2", "loop", ""), item("3", "x", "10", "loop"), item("4", "x", "2", "loop"), item("5", "y", "2", "loop"), item("6", "b", "")];
  assert.equal(text(groupRounds(items)), "a loop(#2(x y) #10(x)) b");
});
test("loops in loops", () => {
  const items = [item("1", "out", ""), item("2", "in", "0", "out"), item("3", "in", "1", "out"), item("4", "x", "0.0", "in"), item("5", "x", "0.1", "in"), item("6", "x", "1.0", "in")];
  const all = groupRounds(items);
  assert.equal(text(all), "out(#0(in(#0(x) #1(x))) #1(in(#0(x))))");
  assert.deepEqual(pathTo(all, "6"), ["1", "1 round 1", "3", "3 round 0"]);
  assert.deepEqual(pathTo(all, "1"), []);
  assert.equal(pathTo(all, "7"), undefined);
});
test("without a run there are no rounds, and nothing gets lost", () => {
  assert.equal(text(groupRounds([{ id: "l", name: "l" }, { id: "x", name: "x", inside: "l" }])), "l(x)");
  assert.equal(text(groupRounds([item("1", "x", "0", "gone")])), "x");
  assert.equal(text(groupRounds([item("1", "l", ""), item("2", "x", "odd", "l")])), "l x");
  assert.equal(text(groupRounds([{ id: "a", name: "a", inside: "b" }, { id: "b", name: "b", inside: "a" }])), "a(b)");
});
test("how a round is doing", () => {
  const [loop] = groupRounds([item("1", "l", ""), item("2", "x", "0", "l", { state: "done", started: 10, ended: 20 }), item("3", "y", "0", "l", { state: "failed", started: 20, ended: 50 }), item("4", "x", "1", "l", { state: "running", started: 30 })]);
  const [a, b] = loop!.below;
  assert.ok(a?.kind === "round" && a.state === "failed" && a.started === 10 && a.ended === 50);
  assert.ok(b?.kind === "round" && b.state === "running" && b.ended === undefined);
  assert.equal(together([]), "none");
});
test("durations", () => {
  assert.deepEqual([0, 340, 1234, 59_990, 125_000, 3_780_000, 187_200_000].map(duration), ["0 ms", "340 ms", "1.2 s", "1 m 00 s", "2 m 05 s", "1 h 03 m", "2 d 4 h"]);
});

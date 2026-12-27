import assert from "node:assert/strict";
import { test } from "node:test";
import { boxesOf, canConnect, cardHeight, depthOf, flowInside, flowLineId, flowOrder, freePlace, loopAt, moveBy, roomOn, wayY, type FlowNode } from "./layout.ts";

const step = (id: string, x: number, y: number, inside?: string, kind: "step" | "loop" | "trigger" = "step"): FlowNode => ({ id, kind, x, y, inside, card: { title: id } });

test("height of a card and its ways", () => {
  assert.equal(cardHeight([{ id: null }]), 60);
  assert.equal(cardHeight([]), 60);
  assert.equal(cardHeight([{ id: "true" }, { id: "false" }]), 60 + 40 + 10);
  assert.equal(wayY([{ id: null }], 0), 30);
  assert.equal(wayY([{ id: "true" }, { id: "false" }], 1), 90);
});
test("a loop is as large as what is in it", () => {
  const empty = boxesOf([step("l", 100, 100, undefined, "loop")]).get("l");
  assert.deepEqual(empty, { x: 100, y: 100, width: 300, height: 160 });
  const nodes = [step("l", 100, 100, undefined, "loop"), step("a", 120, 180, "l"), step("b", 500, 300, "l")];
  assert.deepEqual(boxesOf(nodes).get("l"), { x: 100, y: 100, width: 680, height: 280 });
  // It also grows to the left and to the top, with room for its head.
  assert.deepEqual(boxesOf([nodes[0]!, step("a", 0, 100, "l")]).get("l"), { x: -20, y: 20, width: 420, height: 160 });
});
test("loops in loops", () => {
  const nodes = [step("in", 120, 180, "out", "loop"), step("a", 140, 260, "in"), step("out", 100, 100, undefined, "loop")];
  const b = boxesOf(nodes);
  assert.deepEqual(b.get("in"), { x: 120, y: 180, width: 300, height: 160 });
  assert.deepEqual(b.get("out"), { x: 100, y: 100, width: 360, height: 260 });
  assert.equal(depthOf(new Map(nodes.map((n) => [n.id, n])), "a"), 2);
  assert.deepEqual(flowInside(nodes, "out"), ["in", "a"]);
  assert.equal(loopAt(nodes, b, 150, 280), "in");
  assert.equal(loopAt(nodes, b, 110, 110), "out");
  assert.equal(loopAt(nodes, b, 150, 280, new Set(["in"])), "out");
  assert.equal(loopAt(nodes, b, 0, 0), undefined);
});
test("wrong data ends", () => {
  const nodes = [step("a", 0, 0, "b", "loop"), step("b", 0, 0, "a", "loop"), step("c", 0, 0, "c", "loop"), step("d", 0, 0, "gone")];
  assert.equal(boxesOf(nodes).size, 4);
  assert.equal(flowOrder(nodes, []).length, 4);
  assert.equal(moveBy(nodes, new Map([["a", { x: 1, y: 1 }]])).length, 2);
  assert.ok(depthOf(new Map(nodes.map((n) => [n.id, n])), "a") < 3);
});
test("what is in a loop moves along, but only once", () => {
  const nodes = [step("l", 0, 0, undefined, "loop"), step("a", 10, 100, "l"), step("b", 900, 0)];
  assert.deepEqual(moveBy(nodes, new Map([["l", { x: 5, y: 5 }], ["a", { x: 5, y: 5 }]])), [{ id: "l", x: 5, y: 5 }, { id: "a", x: 15, y: 105 }]);
  assert.deepEqual(moveBy(nodes, new Map([["b", { x: 0, y: 0 }]])), []);
});
test("which lines are possible", () => {
  const nodes = [step("t", 0, 0, undefined, "trigger"), step("a", 0, 0), step("b", 0, 0), step("l", 0, 0, undefined, "loop"), step("i", 0, 0, "l")];
  const lines = [{ from: "t", to: "a" }, { from: "a", to: "b" }];
  const can = (from: string, to: string, way: string | null = null) => canConnect(nodes, lines, { from, to, way });
  assert.equal(can("b", "l"), true);
  assert.equal(can("a", "b"), false);
  assert.equal(can("a", "b", "failed"), true);
  assert.equal(can("b", "a"), false);
  assert.equal(can("a", "a"), false);
  assert.equal(can("a", "t"), false);
  assert.equal(can("a", "i"), false);
  assert.equal(can("i", "a"), false);
  assert.equal(flowLineId({ from: "a", to: "b" }), flowLineId({ from: "a", way: null, to: "b" }));
});
test("order for the keyboard and the list", () => {
  const nodes = [step("c", 0, 0), step("i", 0, 0, "l"), step("l", 0, 0, undefined, "loop"), step("a", 0, 0), step("t", 0, 0, undefined, "trigger"), step("alone", 0, 0)];
  const lines = [{ from: "t", to: "a" }, { from: "a", to: "l" }, { from: "l", to: "c" }, { from: "a", to: "c" }];
  assert.deepEqual(flowOrder(nodes, lines).map((n) => n.id), ["t", "a", "l", "i", "c", "alone"]);
});
test("room for a new step", () => {
  const nodes = [step("a", 0, 0), step("b", 320, 0), step("c", 640, 0), step("d", 320, 200)];
  const lines = [{ from: "a", to: "b" }, { from: "b", to: "c" }];
  const boxes = boxesOf(nodes);
  assert.deepEqual(roomOn(nodes, lines, boxes, lines[0]!), { id: "b", x: 320, y: 0, moves: [{ id: "b", x: 640, y: 0 }, { id: "c", x: 960, y: 0 }] });
  assert.deepEqual(freePlace(nodes, boxes, 320, 0), { x: 320, y: 80 });
  assert.deepEqual(freePlace(nodes, boxes, 320, 0, "l"), { x: 320, y: 0 });
});

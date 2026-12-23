import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMermaid, unwrapFence } from "./mermaid-parse";
import { layoutFlowchart, layoutSequence, textSize } from "./mermaid-layout";
import { SIZE_MAX_HEIGHT, clampZoom, fitZoom, overflows, scaledBox, zoomBy } from "./mermaid-zoom";

test("flowchart: nodes, shapes, edges, labels and subgraphs", () => {
  const chart = parseMermaid(`flowchart LR
    A[Start] --> B{Ready?}
    B -->|yes| C[(Store)]
    B -->|no| D(Retry)
    subgraph api [API]
      C --> E((Done))
    end
    D -.-> A`);
  assert.equal(chart?.kind, "flowchart");
  if (chart?.kind !== "flowchart") return;
  assert.equal(chart.direction, "LR");
  const byId = new Map(chart.nodes.map((n) => [n.id, n]));
  assert.deepEqual(
    ["A", "B", "C", "D", "E"].map((id) => [id, byId.get(id)?.label, byId.get(id)?.shape]),
    [
      ["A", "Start", "process"],
      ["B", "Ready?", "decision"],
      ["C", "Store", "database"],
      ["D", "Retry", "rounded"],
      ["E", "Done", "circle"],
    ],
  );
  assert.equal(chart.edges.length, 5);
  assert.deepEqual(
    chart.edges.map((e) => [e.from, e.to, e.label, !!e.dashed]),
    [
      ["A", "B", undefined, false],
      ["B", "C", "yes", false],
      ["B", "D", "no", false],
      ["C", "E", undefined, false],
      ["D", "A", undefined, true],
    ],
  );
  // Members of the subgraph carry its id; nodes outside do not.
  assert.equal(byId.get("C")?.group, "api");
  assert.equal(byId.get("E")?.group, "api");
  assert.equal(byId.get("A")?.group, undefined);
  assert.deepEqual(chart.groups, [{ id: "api", title: "API" }]);
});

test("flowchart: fan-out with &, `TD` normalised to TB, comments and style lines ignored", () => {
  const chart = parseMermaid(`graph TD
    %% a comment
    classDef hot fill:#f00
    A & B --> C --> D
    style A stroke:#000
    click A "https://x"`);
  assert.equal(chart?.kind, "flowchart");
  if (chart?.kind !== "flowchart") return;
  assert.equal(chart.direction, "TB");
  assert.deepEqual(
    chart.edges.map((e) => `${e.from}->${e.to}`),
    ["A->C", "B->C", "C->D"],
  );
  assert.deepEqual(
    chart.nodes.map((n) => n.id),
    ["A", "B", "C", "D"],
  );
});

test("flowchart: a cycle does not hang the layout and every node is placed", () => {
  const chart = parseMermaid("flowchart TB\nA --> B\nB --> C\nC --> A");
  if (chart?.kind !== "flowchart") return assert.fail("expected a flowchart");
  const layout = layoutFlowchart(chart);
  assert.equal(layout.nodes.length, 3);
  for (const n of layout.nodes) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), "finite position");
    assert.ok(n.x >= 0 && n.y >= 0, "non-negative position");
  }
  assert.ok(layout.width > 0 && layout.height > 0);
});

test("flowchart layout: ranks run along the flow axis, groups wrap their members", () => {
  const chart = parseMermaid(`flowchart TB
    A[One] --> B[Two] --> C[Three]
    subgraph g [Group]
      B
      C
    end`);
  if (chart?.kind !== "flowchart") return assert.fail("expected a flowchart");
  const layout = layoutFlowchart(chart);
  const at = new Map(layout.nodes.map((n) => [n.node.id, n]));
  const a = at.get("A")!;
  const b = at.get("B")!;
  const c = at.get("C")!;
  // TB: each rank sits below the previous one, centred on the same column.
  assert.ok(a.y < b.y && b.y < c.y, "ranks descend");
  assert.ok(Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)) < 0.001, "centred on one column");
  const group = layout.groups.find((g) => g.id === "g")!;
  for (const n of [b, c]) {
    assert.ok(n.x >= group.x && n.x + n.width <= group.x + group.width, "member inside the group box horizontally");
    assert.ok(n.y >= group.y && n.y + n.height <= group.y + group.height, "member inside the group box vertically");
  }
  assert.ok(a.y + a.height <= group.y, "A sits above the group box");
});

test("flowchart layout: LR puts ranks left to right", () => {
  const chart = parseMermaid("flowchart LR\nA --> B --> C");
  if (chart?.kind !== "flowchart") return assert.fail("expected a flowchart");
  const layout = layoutFlowchart(chart);
  const xs = layout.nodes.map((n) => n.x);
  assert.deepEqual([...xs].sort((p, q) => p - q), xs, "x increases along the flow");
});

test("sequenceDiagram: participants, messages, notes and arrows", () => {
  const diagram = parseMermaid(`sequenceDiagram
    participant U as User
    participant S as Server
    U->>S: GET /api
    S-->>U: 200 OK
    Note over U,S: handshake
    S->>S: refresh cache
    U-xS: abort`);
  assert.equal(diagram?.kind, "sequence");
  if (diagram?.kind !== "sequence") return;
  assert.deepEqual(
    diagram.participants.map((p) => `${p.id}=${p.label}`),
    ["U=User", "S=Server"],
  );
  assert.equal(diagram.items.length, 5);
  const [first, second, note, self, cross] = diagram.items;
  assert.deepEqual([first?.message?.from, first?.message?.to, first?.message?.text, first?.message?.dashed, first?.message?.head], ["U", "S", "GET /api", false, "open"]);
  assert.deepEqual([second?.message?.text, second?.message?.dashed], ["200 OK", true]);
  assert.deepEqual(note?.note, { over: ["U", "S"], text: "handshake", position: "over" });
  assert.equal(self?.message?.from, self?.message?.to);
  assert.equal(cross?.message?.head, "cross");
});

test("sequence layout: lifelines are ordered, rows descend and self-calls take extra room", () => {
  const diagram = parseMermaid(`sequenceDiagram
    participant A
    participant B
    A->>B: one
    B->>B: think
    B->>A: two`);
  if (diagram?.kind !== "sequence") return assert.fail("expected a sequence diagram");
  const layout = layoutSequence(diagram);
  const [a, b] = layout.participants;
  assert.ok(a!.x < b!.x, "declaration order left to right");
  const ys = layout.rows.map((r) => r.y);
  assert.deepEqual([...ys].sort((p, q) => p - q), ys, "rows descend");
  const selfRow = layout.rows[1]!;
  const gap = layout.rows[2]!.y - selfRow.y;
  assert.ok(gap > 34, "self-call row is taller than a plain message");
  assert.ok(layout.lifelineBottom > layout.rows.at(-1)!.y);
});

test("unsupported diagram types parse to null so the caller keeps the source", () => {
  for (const src of ["gantt\ntitle X", "pie\n\"a\": 1", "classDiagram\nA <|-- B", "journey\ntitle X", "random text"]) {
    assert.equal(parseMermaid(src), null, src);
  }
  assert.equal(parseMermaid("sequenceDiagram"), null, "no participants → nothing to draw");
});

test("fences are unwrapped and <br> becomes a line break", () => {
  assert.equal(unwrapFence("```mermaid\nflowchart LR\nA-->B\n```"), "flowchart LR\nA-->B");
  assert.equal(unwrapFence("flowchart LR\nA-->B"), "flowchart LR\nA-->B");
  const chart = parseMermaid("```mermaid\nflowchart LR\nA[line one<br/>line two]-->B\n```");
  if (chart?.kind !== "flowchart") return assert.fail("expected a flowchart");
  assert.equal(chart.nodes[0]!.label, "line one\nline two");
  assert.equal(textSize("line one\nline two").lines.length, 2);
});

test("a node without a label shows its id; quoted labels drop their quotes", () => {
  const chart = parseMermaid('flowchart LR\nA --> B["quoted label"]');
  if (chart?.kind !== "flowchart") return assert.fail("expected a flowchart");
  const byId = new Map(chart.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get("A")?.label, "A");
  assert.equal(byId.get("B")?.label, "quoted label");
});


test("zoom clamps to the allowed range and never collapses on bad input", () => {
  assert.equal(clampZoom(1), 1);
  assert.equal(clampZoom(100), 4, "capped at 400%");
  assert.equal(clampZoom(0.01), 0.25, "floored at 25%");
  assert.equal(clampZoom(Number.NaN), 1);
  assert.equal(clampZoom(Number.POSITIVE_INFINITY), 1);
  assert.equal(zoomBy(1, 1.25), 1.25);
  assert.equal(zoomBy(4, 1.25), 4, "stays at the cap");
  assert.equal(zoomBy(0.25, 0.8), 0.25, "stays at the floor");
});

test("fit zoom shows the whole diagram, but never magnifies past 100%", () => {
  // A wide diagram in a small frame: scaled down to fit with padding on both sides.
  const fit = fitZoom({ width: 400, height: 300 }, { width: 800, height: 200 }, 12);
  assert.ok(Math.abs(fit - (400 - 24) / 800) < 1e-9);
  // A tiny diagram stays at 100% — never blown up.
  assert.equal(fitZoom({ width: 400, height: 300 }, { width: 40, height: 20 }, 12), 1);
  // Tall diagrams are limited by height.
  const tall = fitZoom({ width: 400, height: 300 }, { width: 100, height: 600 }, 12);
  assert.ok(Math.abs(tall - (300 - 24) / 600) < 1e-9);
  // A diagram too big to fit even at the floor stops at 25% rather than shrinking out of sight.
  assert.equal(fitZoom({ width: 400, height: 300 }, { width: 100, height: 1200 }, 12), 0.25);
  // Unknown measurements leave the zoom alone instead of collapsing the view.
  assert.equal(fitZoom({ width: 0, height: 0 }, { width: 800, height: 600 }), 1);
  assert.equal(fitZoom({ width: 400, height: 300 }, { width: 0, height: 0 }), 1);
});

test("scaled box and overflow follow the zoom factor", () => {
  assert.deepEqual(scaledBox({ width: 300, height: 200 }, 2), { width: 600, height: 400 });
  assert.deepEqual(scaledBox({ width: 301, height: 199 }, 0.5), { width: 151, height: 100 });
  assert.equal(overflows({ width: 400, height: 300 }, { width: 300, height: 200 }), false);
  assert.equal(overflows({ width: 400, height: 300 }, { width: 500, height: 200 }), true);
  assert.equal(overflows({ width: 0, height: 0 }, { width: 500, height: 200 }), false, "unmeasured frame → no auto-fit");
});

test("fit is idempotent: pressing it twice lands on the same zoom (no ratcheting down)", () => {
  // The frame's usable height is its size cap, not the already-shrunk content — so a second fit
  // must return the same number rather than shrinking again.
  const cap = SIZE_MAX_HEIGHT.md!;
  const box = { width: 600, height: cap };
  const content = { width: 900, height: 1200 };
  const first = fitZoom(box, content, 12);
  const second = fitZoom(box, content, 12);
  assert.equal(first, second);
  assert.ok(first > 0.25 && first < 1, "a big diagram shrinks but stays above the floor");
  // size caps line up with the frames the component uses (rem × 16).
  assert.deepEqual([SIZE_MAX_HEIGHT.sm, SIZE_MAX_HEIGHT.md, SIZE_MAX_HEIGHT.lg], [256, 384, 576]);
  assert.equal(SIZE_MAX_HEIGHT.full, Number.POSITIVE_INFINITY);
});

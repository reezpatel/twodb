/**
 * Layout for the small Mermaid subset: flowchart ranks (layered) and sequence
 * lifelines. Pure geometry — no React, no DOM — so the maths is unit-testable
 * and the renderer stays a dumb SVG painter.
 */
import type { Flowchart, FlowDirection, FlowNode, SequenceDiagram } from "./mermaid-parse";

export interface PlacedNode {
  node: FlowNode;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedEdge {
  from: PlacedNode;
  to: PlacedNode;
  label?: string;
  dashed?: boolean;
  both?: boolean;
  plain?: boolean;
  head?: "cross" | "circle";
  /** SVG path `d`. */
  path: string;
  labelX: number;
  labelY: number;
}

export interface PlacedGroup {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
}

export interface FlowchartLayout {
  direction: FlowDirection;
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  groups: PlacedGroup[];
  width: number;
  height: number;
}

/** Text metrics estimated from the character count (no DOM measurement needed). */
export const CHAR_W = 6.9;
export const LINE_H = 16;
export const FONT_SIZE = 12;

export function textSize(text: string): { width: number; height: number; lines: string[] } {
  const lines = text.split("\n");
  const longest = lines.reduce((n, l) => Math.max(n, l.length), 0);
  return { width: Math.max(28, longest * CHAR_W), height: Math.max(LINE_H, lines.length * LINE_H), lines };
}

export const NODE_PAD_X = 14;
export const NODE_PAD_Y = 9;
const GAP_X = 46;
const GAP_Y = 40;
const GROUP_PAD = 16;
const GROUP_HEAD = 20;

/** Longest-path rank with cycle tolerance: a back edge is simply not followed. */
function rank(nodes: FlowNode[], edges: Flowchart["edges"]): Map<string, number> {
  const outgoing = new Map<string, string[]>();
  for (const n of nodes) outgoing.set(n.id, []);
  for (const e of edges) if (outgoing.has(e.from) && outgoing.has(e.to)) outgoing.get(e.from)!.push(e.to);

  const depthFromEnd = new Map<string, number>();
  const visiting = new Set<string>();
  const walk = (id: string): number => {
    const known = depthFromEnd.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0; // cycle: break it here
    visiting.add(id);
    let r = 0;
    for (const next of outgoing.get(id) ?? []) r = Math.max(r, walk(next) + 1);
    visiting.delete(id);
    depthFromEnd.set(id, r);
    return r;
  };
  for (const n of nodes) walk(n.id);
  const max = [...depthFromEnd.values()].reduce((m, r) => Math.max(m, r), 0);
  const ranks = new Map<string, number>();
  for (const [id, r] of depthFromEnd) ranks.set(id, max - r);
  return ranks;
}

export function layoutFlowchart(chart: Flowchart): FlowchartLayout {
  const ranks = rank(chart.nodes, chart.edges);
  const sized = chart.nodes.map((node) => {
    const size = textSize(node.label);
    return {
      node,
      width: Math.max(48, size.width + NODE_PAD_X * 2),
      height: Math.max(34, size.height + NODE_PAD_Y * 2),
    };
  });

  // Bucket by rank, keeping declaration order inside a rank.
  const columns = new Map<number, typeof sized>();
  for (const s of sized) {
    const r = ranks.get(s.node.id) ?? 0;
    const bucket = columns.get(r) ?? [];
    bucket.push(s);
    columns.set(r, bucket);
  }
  const rankCount = columns.size === 0 ? 0 : Math.max(...columns.keys()) + 1;
  const vertical = chart.direction === "TB" || chart.direction === "BT";

  const placed: PlacedNode[] = [];
  const rankExtent: number[] = [];
  const rankBreadth: number[] = [];
  for (let r = 0; r < rankCount; r++) {
    const bucket = columns.get(r) ?? [];
    rankExtent[r] = bucket.reduce((m, s) => Math.max(m, vertical ? s.height : s.width), 0);
    rankBreadth[r] = bucket.reduce((sum, s, i) => sum + (vertical ? s.width : s.height) + (i > 0 ? GAP_X : 0), 0);
  }
  const maxBreadth = rankBreadth.reduce((m, b) => Math.max(m, b), 0);

  let flow = 0;
  for (let r = 0; r < rankCount; r++) {
    const bucket = columns.get(r) ?? [];
    let cross = (maxBreadth - (rankBreadth[r] ?? 0)) / 2;
    for (const s of bucket) {
      const crossSize = vertical ? s.width : s.height;
      const flowSize = vertical ? s.height : s.width;
      // Centre each node inside its rank band so arrows stay straight.
      const crossPos = cross;
      const flowPos = flow + (rankExtent[r]! - flowSize) / 2;
      placed.push(vertical ? { ...s, x: crossPos, y: flowPos } : { ...s, x: flowPos, y: crossPos });
      cross += crossSize + GAP_X;
    }
    flow += rankExtent[r]! + GAP_Y;
  }

  // BT / RL flip the flow axis.
  if (chart.direction === "BT" || chart.direction === "RL") {
    const total = flow - GAP_Y;
    for (const p of placed) {
      if (vertical) p.y = total - p.y - p.height;
      else p.x = total - p.x - p.width;
    }
  }

  // subgraph boxes: bounding box of the members; nested groups sit inside their parent.
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const depthOf = (id: string, guard = 0): number => {
    const g = chart.groups.find((x) => x.id === id);
    if (!g?.parent || guard > 8) return 0;
    return 1 + depthOf(g.parent, guard + 1);
  };
  const groups: PlacedGroup[] = [];
  for (const g of chart.groups) {
    const members: PlacedNode[] = [];
    for (const p of placed) {
      let owner = p.node.group;
      let guard = 0;
      while (owner && owner !== g.id && guard++ < 8) owner = chart.groups.find((x) => x.id === owner)?.parent;
      if (owner === g.id) members.push(p);
    }
    if (members.length === 0) continue;
    const d = depthOf(g.id);
    const pad = GROUP_PAD + d * 8;
    const minX = Math.min(...members.map((m) => m.x)) - pad;
    const minY = Math.min(...members.map((m) => m.y)) - pad - GROUP_HEAD;
    const maxX = Math.max(...members.map((m) => m.x + m.width)) + pad;
    const maxY = Math.max(...members.map((m) => m.y + m.height)) + pad;
    groups.push({ id: g.id, title: g.title, x: minX, y: minY, width: maxX - minX, height: maxY - minY, depth: d });
  }
  groups.sort((a, b) => a.depth - b.depth);

  // Shift so nothing sits at a negative coordinate (group boxes may extend past the nodes).
  const shiftX = Math.min(0, ...groups.map((g) => g.x));
  const shiftY = Math.min(0, ...groups.map((g) => g.y));
  if (shiftX !== 0 || shiftY !== 0) {
    for (const p of placed) {
      p.x -= shiftX;
      p.y -= shiftY;
    }
    for (const g of groups) {
      g.x -= shiftX;
      g.y -= shiftY;
    }
  }

  const edges = chart.edges
    .map((e) => {
      const from = byId.get(e.from);
      const to = byId.get(e.to);
      if (!from || !to) return null;
      return { ...routeEdge(from, to, vertical), ...e, from, to } as PlacedEdge;
    })
    .filter((e): e is PlacedEdge => e !== null);

  const width = Math.max(0, ...placed.map((p) => p.x + p.width), ...groups.map((g) => g.x + g.width));
  const height = Math.max(0, ...placed.map((p) => p.y + p.height), ...groups.map((g) => g.y + g.height));
  return { direction: chart.direction, nodes: placed, edges, groups, width, height };
}

/** Cubic curve from one box edge to another, leaving and entering along the flow axis. */
function routeEdge(from: PlacedNode, to: PlacedNode, vertical: boolean): Pick<PlacedEdge, "path" | "labelX" | "labelY"> {
  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  const tx = to.x + to.width / 2;
  const ty = to.y + to.height / 2;
  if (vertical) {
    const down = ty >= fy;
    const sy = down ? from.y + from.height : from.y;
    const ey = down ? to.y : to.y + to.height;
    const mid = (sy + ey) / 2;
    return {
      path: `M ${fx} ${sy} C ${fx} ${mid}, ${tx} ${mid}, ${tx} ${ey}`,
      labelX: (fx + tx) / 2,
      labelY: (sy + ey) / 2,
    };
  }
  const right = tx >= fx;
  const sx = right ? from.x + from.width : from.x;
  const ex = right ? to.x : to.x + to.width;
  const mid = (sx + ex) / 2;
  return {
    path: `M ${sx} ${fy} C ${mid} ${fy}, ${mid} ${ty}, ${ex} ${ty}`,
    labelX: (sx + ex) / 2,
    labelY: (fy + ty) / 2,
  };
}

// ---------------------------------------------------------------------------
// sequenceDiagram
// ---------------------------------------------------------------------------

export const SEQ_HEAD_H = 32;
export const SEQ_ROW_H = 34;
export const SEQ_COL_MIN = 120;
export const SEQ_SIDE = 16;

export type SeqRow =
  | { kind: "message"; y: number; fromX: number; toX: number; text: string; dashed: boolean; head: string; self: boolean }
  | { kind: "note"; y: number; x: number; width: number; text: string };

export interface SeqLayout {
  participants: Array<{ id: string; label: string; x: number; width: number }>;
  rows: SeqRow[];
  width: number;
  height: number;
  lifelineBottom: number;
}

export function layoutSequence(diagram: SequenceDiagram): SeqLayout {
  const sized = diagram.participants.map((p) => {
    const size = textSize(p.label);
    return { ...p, width: Math.max(SEQ_COL_MIN, size.width + 28) };
  });
  const participants: Array<{ id: string; label: string; x: number; width: number }> = [];
  let x = SEQ_SIDE;
  for (const p of sized) {
    participants.push({ id: p.id, label: p.label, x, width: p.width });
    x += p.width + 12;
  }
  const width = Math.max(x, SEQ_COL_MIN);
  const centerOf = new Map(participants.map((p) => [p.id, p.x + p.width / 2]));

  const rows: SeqRow[] = [];
  let y = SEQ_HEAD_H + 18;
  for (const item of diagram.items) {
    if (item.kind === "note" && item.note) {
      const text = item.note.text;
      const noteW = Math.min(Math.max(120, textSize(text).width + 20), width - SEQ_SIDE * 2);
      const anchor = centerOf.get(item.note.over[0] ?? "") ?? width / 2;
      const pos = item.note.position;
      const nx = pos === "left" ? Math.max(0, anchor - noteW - 8) : pos === "right" ? Math.min(width - noteW, anchor + 8) : Math.max(0, Math.min(width - noteW, anchor - noteW / 2));
      rows.push({ kind: "note", y, x: nx, width: noteW, text });
      y += textSize(text).height + 26;
      continue;
    }
    const m = item.message;
    if (!m) continue;
    const fromX = centerOf.get(m.from) ?? 0;
    const toX = centerOf.get(m.to) ?? 0;
    const self = m.from === m.to;
    rows.push({ kind: "message", y, fromX, toX, text: m.text, dashed: m.dashed, head: m.head, self });
    y += self ? SEQ_ROW_H + 14 : SEQ_ROW_H;
  }
  const lifelineBottom = y - 6;
  return { participants, rows, width, height: lifelineBottom + 14, lifelineBottom };
}


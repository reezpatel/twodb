import type { StepCardContent, StepWay } from "./types.ts";

/** All places are those on the canvas, also of steps in a loop. */
export interface FlowStepNode {
  id: string;
  kind: "trigger" | "step" | "loop";
  x: number;
  y: number;
  /** The loop that it is in. */
  inside?: string;
  card: StepCardContent;
}
export interface FlowNoteNode {
  id: string;
  kind: "note";
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}
export type FlowNode = FlowStepNode | FlowNoteNode;
export interface FlowLine {
  from: string;
  /** Without a name it is the usual way. */
  way?: string | null;
  to: string;
  /** For showing a run. */
  state?: "idle" | "taken" | "running" | "skipped";
  /** Instead of the name of the way. */
  label?: string;
}
export interface FlowMove {
  id: string;
  x: number;
  y: number;
  /** Only if it changes: the loop that it is in now, or `null` for none. */
  inside?: string | null;
}
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

// All fit to the grid, so that what is moved into a loop stays in line with the others.
export const CARD_WIDTH = 240;
export const HEAD = 60;
const WAY = 20;
const WAYS_END = 10;
/** Around the steps of a loop. On the right is room for the `+` of the last step. */
const FRAME = 20;
const FRAME_END = 40;
const EMPTY = 100;
/** Between two cards. */
export const GAP = 80;
export const GRID = 10;

const ONE: StepWay[] = [{ id: null }];
export const waysOf = (ways?: readonly StepWay[]) => ways ?? ONE;
/** Whether the ways need a line each, with their names. */
export const named = (ways: readonly StepWay[]) => ways.length > 1 || (ways[0]?.id ?? null) !== null;
export const cardHeight = (ways: readonly StepWay[]) => HEAD + (named(ways) ? ways.length * WAY + WAYS_END : 0);
/** The middle of a way, from the top of the card. */
export const wayY = (ways: readonly StepWay[], i: number) => (named(ways) ? HEAD + i * WAY + WAY / 2 : HEAD / 2);
export const snap = (v: number) => Math.round(v / GRID) * GRID;
/** What a line is called in `selected`. */
export const flowLineId = (l: FlowLine) => `line ${JSON.stringify([l.from, l.way ?? null, l.to])}`;

/** The ids of everything in this loop, also in loops inside of it. */
export function flowInside(nodes: readonly FlowNode[], loop: string): string[] {
  const out = new Set<string>();
  const add = (id: string) => {
    for (const n of nodes) {
      if (n.kind === "note" || n.inside !== id || n.id === loop || out.has(n.id)) continue;
      out.add(n.id);
      add(n.id);
    }
  };
  add(loop);
  return [...out];
}

/** Where everything is and how large. Loops are as large as what is in them needs. */
export function boxesOf(nodes: readonly FlowNode[]): Map<string, Box> {
  const out = new Map<string, Box>();
  const kids = new Map<string, FlowStepNode[]>();
  for (const n of nodes) if (n.kind !== "note" && n.inside) kids.set(n.inside, [...(kids.get(n.inside) ?? []), n]);
  const open = new Set<string>();
  const of = (n: FlowNode): Box => {
    const had = out.get(n.id);
    if (had) return had;
    if (n.kind === "note") {
      out.set(n.id, { x: n.x, y: n.y, width: n.width, height: n.height });
      return out.get(n.id)!;
    }
    const head = cardHeight(waysOf(n.card.ways));
    let box: Box = { x: n.x, y: n.y, width: CARD_WIDTH, height: head };
    if (n.kind === "loop") {
      open.add(n.id);
      const inner = (kids.get(n.id) ?? []).filter((k) => !open.has(k.id)).map(of);
      open.delete(n.id);
      const x = Math.min(n.x, ...inner.map((b) => b.x - FRAME));
      const y = Math.min(n.y, ...inner.map((b) => b.y - FRAME - head));
      const right = Math.max(n.x + CARD_WIDTH + FRAME + FRAME_END, ...inner.map((b) => b.x + b.width + FRAME_END));
      const end = Math.max(...(inner.length ? inner.map((b) => b.y + b.height + FRAME) : [n.y + head + EMPTY]));
      box = { x, y, width: right - x, height: end - y };
    }
    out.set(n.id, box);
    return box;
  };
  nodes.forEach(of);
  return out;
}

/** How deep a node is in loops. */
export function depthOf(byId: ReadonlyMap<string, FlowNode>, id: string): number {
  const seen = new Set([id]);
  for (let n = byId.get(id); n && n.kind !== "note" && n.inside && !seen.has(n.inside); n = byId.get(n.inside)) seen.add(n.inside);
  return seen.size - 1;
}

/** New places when each of these moves by so much. What is in a loop goes along with it. */
export function moveBy(nodes: readonly FlowNode[], by: ReadonlyMap<string, { x: number; y: number }>): FlowMove[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: FlowMove[] = [];
  for (const n of nodes) {
    let d = by.get(n.id);
    const seen = new Set<string>();
    // The loop farthest outside counts, as otherwise something would move twice.
    for (let up: FlowNode | undefined = n; up && up.kind !== "note" && up.inside && !seen.has(up.inside); up = byId.get(up.inside)) {
      seen.add(up.inside);
      d = by.get(up.inside) ?? d;
    }
    if (d && (d.x || d.y)) out.push({ id: n.id, x: n.x + d.x, y: n.y + d.y });
  }
  return out;
}

/** The innermost loop at this place. */
export function loopAt(nodes: readonly FlowNode[], boxes: ReadonlyMap<string, Box>, x: number, y: number, without: ReadonlySet<string> = new Set()): string | undefined {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let best: { id: string; depth: number } | undefined;
  for (const n of nodes) {
    const b = boxes.get(n.id);
    if (n.kind !== "loop" || without.has(n.id) || !b || x < b.x || y < b.y || x > b.x + b.width || y > b.y + b.height) continue;
    const depth = depthOf(byId, n.id);
    if (!best || depth > best.depth) best = { id: n.id, depth };
  }
  return best?.id;
}

/** Everything that comes after it, and itself. */
function after(lines: readonly FlowLine[], id: string): Set<string> {
  const next = new Map<string, string[]>();
  for (const l of lines) next.set(l.from, [...(next.get(l.from) ?? []), l.to]);
  const out = new Set([id]);
  for (const at of out) next.get(at)?.forEach((t) => out.add(t));
  return out;
}

/** Not into a loop or out of it, not twice, and not in a circle. */
export function canConnect(nodes: readonly FlowNode[], lines: readonly FlowLine[], line: FlowLine): boolean {
  const [from, to] = [nodes.find((n) => n.id === line.from), nodes.find((n) => n.id === line.to)];
  if (!from || !to || from.kind === "note" || to.kind === "note" || to.kind === "trigger" || from.id === to.id) return false;
  if ((from.inside ?? null) !== (to.inside ?? null) || lines.some((l) => flowLineId(l) === flowLineId(line))) return false;
  return !after(lines, to.id).has(from.id);
}

/** From the first to the last, and what is in a loop directly after it. */
export function flowOrder<T extends { id: string; inside?: string; kind?: string }>(nodes: readonly T[], lines: readonly FlowLine[]): T[] {
  const out = new Set<T>();
  const next = new Map<string, FlowLine[]>();
  for (const l of lines) next.set(l.from, [...(next.get(l.from) ?? []), l]);
  const ids = new Set(nodes.map((n) => n.id));
  const level = (inside: string | undefined) => {
    const here = nodes.filter((n) => (n.inside && ids.has(n.inside) ? n.inside : undefined) === inside && !out.has(n));
    const byId = new Map(here.map((n) => [n.id, n]));
    const left = new Map(here.map((n) => [n.id, 0]));
    for (const l of lines) if (byId.has(l.from) && byId.has(l.to)) left.set(l.to, left.get(l.to)! + 1);
    const add = (n: T) => {
      if (out.has(n)) return;
      out.add(n);
      level(n.id);
      for (const l of next.get(n.id) ?? []) {
        const to = byId.get(l.to);
        if (!to) continue;
        left.set(l.to, left.get(l.to)! - 1);
        if (left.get(l.to) === 0) add(to);
      }
    };
    const free = here.filter((n) => left.get(n.id) === 0);
    [...free.filter((n) => n.kind === "trigger"), ...free.filter((n) => n.kind !== "trigger")].forEach(add);
    // Those in a circle.
    here.forEach(add);
  };
  level(undefined);
  nodes.forEach((n) => out.add(n));
  return [...out];
}

const touches = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** From this place downwards, where a new card covers nothing. Loops around it do not count. */
export function freePlace(nodes: readonly FlowNode[], boxes: ReadonlyMap<string, Box>, x: number, y: number, inside?: string): { x: number; y: number } {
  const others = nodes.filter((n) => n.kind !== "note" && n.inside === inside).map((n) => boxes.get(n.id)!);
  let box: Box = { x: snap(x), y: snap(y), width: CARD_WIDTH, height: HEAD };
  for (let hit = others.find((o) => touches(o, box)); hit; hit = others.find((o) => touches(o, box))) box = { ...box, y: Math.ceil((hit.y + hit.height + FRAME) / GRID) * GRID };
  return { x: box.x, y: box.y };
}

/** Where a new step goes on this line, and what has to move to the right for it. */
export function roomOn(nodes: readonly FlowNode[], lines: readonly FlowLine[], boxes: ReadonlyMap<string, Box>, line: FlowLine): FlowMove & { moves: FlowMove[] } {
  const [from, to] = [boxes.get(line.from), boxes.get(line.to)];
  if (!from || !to) return { id: line.to, x: 0, y: 0, moves: [] };
  const x = snap(from.x + from.width + GAP);
  const short = Math.max(0, snap(x + CARD_WIDTH + GAP - to.x));
  const by = new Map(short ? [...after(lines, line.to)].map((id) => [id, { x: short, y: 0 }]) : []);
  return { id: line.to, x, y: snap(to.y), moves: moveBy(nodes, by) };
}

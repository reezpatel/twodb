// Copy and paste, and putting everything in order.
import type { Graph, Line, Step } from "../api/kinetic.ts";
import { around, freeName, renameIn, waysOf } from "./graph.ts";

interface Part {
  kinetic: "steps";
  steps: Step[];
  lines: Line[];
}
/** These steps as text, with everything in loops, and the lines between them. */
export function copied(g: Graph, ids: readonly string[]): string | undefined {
  const chosen = new Set(ids);
  const steps = g.steps.filter((s) => chosen.has(s.id) || around(g, s.id).some((l) => chosen.has(l.id)));
  if (!steps.length) return undefined;
  const all = new Set(steps.map((s) => s.id));
  return JSON.stringify({ kinetic: "steps", steps, lines: g.lines.filter((l) => all.has(l.from) && all.has(l.to)) } satisfies Part, null, 2);
}
/** Undefined: the text is something else. The names of the new steps are also changed in their expressions. */
export function pasted(g: Graph, text: string, at?: { x: number; y: number }): { graph: Graph; ids: string[] } | undefined {
  let p: Part;
  try {
    p = JSON.parse(text) as Part;
  } catch {
    return undefined;
  }
  if (p?.kinetic !== "steps" || !Array.isArray(p.steps) || !Array.isArray(p.lines) || !p.steps.length || !p.steps.every((s) => typeof s?.id === "string" && typeof s.name === "string" && s.does?.kind)) return undefined;
  const ids = new Map(p.steps.map((s) => [s.id, Math.random().toString(36).slice(2, 10).padEnd(8, "0")]));
  const [left, top] = [Math.min(...p.steps.map((s) => s.x)), Math.min(...p.steps.map((s) => s.y))];
  const [dx, dy] = at ? [at.x - left, at.y - top] : [40, 40];
  let graph = g;
  const renamed: [string, string][] = [];
  const added: Step[] = [];
  for (const s of p.steps) {
    const name = freeName(graph, s.name);
    if (name !== s.name) renamed.push([s.name, name]);
    const step: Step = { ...s, id: ids.get(s.id)!, name, inside: s.inside ? (ids.get(s.inside) ?? null) : null, x: Math.round(s.x + dx), y: Math.round(s.y + dy) };
    added.push(step);
    graph = { ...graph, steps: [...graph.steps, step] };
  }
  const mine = new Set(added.map((s) => s.id));
  // Only among themselves: what came from outside keeps its name. All at once, so that a new name is not changed again.
  const marks = renamed.map(([old, now], i) => [old, `kinetic_new_${i}_`, now] as const);
  const fix = (s: Step) => {
    let does = s.does;
    for (const [old, mark] of marks) does = renameIn(does, old, mark);
    for (const [, mark, now] of marks) does = renameIn(does, mark, now);
    return { ...s, does };
  };
  return {
    graph: { ...graph, steps: graph.steps.map((s) => (mine.has(s.id) ? fix(s) : s)), lines: [...g.lines, ...p.lines.filter((l) => ids.has(l.from) && ids.has(l.to)).map((l) => ({ ...l, from: ids.get(l.from)!, to: ids.get(l.to)! }))] },
    ids: added.map((s) => s.id),
  };
}

const CARD = { width: 240, head: 60, way: 20, end: 10 };
const SPACE = { x: 90, y: 40 };
const FRAME = { left: 20, right: 40, top: 20, bottom: 20 };
interface Box {
  id: string;
  width: number;
  height: number;
  /** Of a loop: the places in it, from its corner. */
  inner?: Map<string, { x: number; y: number }>;
}
/** From left to right in the order of the lines, without anything on top of each other. Notes stay. */
export function tidy(g: Graph): Graph {
  const places = new Map<string, { x: number; y: number }>();
  const card = (s: Step) => {
    const ways = waysOf(s);
    return CARD.head + (ways.length > 1 || (ways.length === 1 && ways[0] !== null) ? ways.length * CARD.way + CARD.end : 0);
  };
  const level = (inside: string | null, depth: number): { at: Map<string, { x: number; y: number }>; width: number; height: number } => {
    const boxes: Box[] = [
      ...(inside === null ? g.triggers.map((t) => ({ id: t.id, width: CARD.width, height: CARD.head })) : []),
      ...g.steps
        .filter((s) => (s.inside ?? null) === inside)
        .map((s): Box => {
          if (s.does.kind !== "for_each" || depth > 20) return { id: s.id, width: CARD.width, height: card(s) };
          const inner = level(s.id, depth + 1);
          const head = card(s);
          const moved = new Map([...inner.at].map(([id, p]) => [id, { x: p.x + FRAME.left, y: p.y + head + FRAME.top }]));
          return { id: s.id, width: Math.max(CARD.width + 60, inner.width + FRAME.left + FRAME.right), height: head + Math.max(100, inner.height + FRAME.top + FRAME.bottom), inner: moved };
        }),
    ];
    const here = new Set(boxes.map((b) => b.id));
    const lines = g.lines.filter((l) => here.has(l.from) && here.has(l.to));
    const column = new Map(boxes.map((b) => [b.id, 0]));
    // As often as there are steps at most, also if somebody made a circle.
    for (let i = 0, more = true; more && i < boxes.length; i++) {
      more = false;
      for (const l of lines) {
        const next = column.get(l.from)! + 1;
        if (next > column.get(l.to)! && next < boxes.length + 1) (column.set(l.to, next), (more = true));
      }
    }
    const y = new Map(boxes.map((b) => [b.id, g.steps.find((s) => s.id === b.id)?.y ?? g.triggers.find((t) => t.id === b.id)?.y ?? 0]));
    const at = new Map<string, { x: number; y: number }>();
    let [x, height] = [0, 0];
    for (let c = 0; c <= Math.max(0, ...column.values()); c++) {
      const some = boxes.filter((b) => column.get(b.id) === c);
      if (!some.length) continue;
      // Beside what leads to it, in the order of its ways.
      const wish = (b: Box) => {
        const come = lines.filter((l) => l.to === b.id && at.has(l.from));
        const way = (l: Line) => Math.max(0, waysOf(g.steps.find((s) => s.id === l.from) ?? ({ does: { kind: "set" } } as Step)).indexOf(l.way ?? null));
        return come.length ? come.reduce((n, l) => n + at.get(l.from)!.y + way(l) * CARD.way, 0) / come.length : c ? 0 : y.get(b.id)!;
      };
      const sorted = some.map((b) => ({ b, wish: wish(b) })).sort((p, q) => p.wish - q.wish || y.get(p.b.id)! - y.get(q.b.id)!);
      let below = 0;
      for (const { b, wish } of sorted) {
        const top = Math.max(below, c ? Math.round(wish / 10) * 10 : 0);
        at.set(b.id, { x, y: top });
        below = top + b.height + SPACE.y;
        height = Math.max(height, top + b.height);
      }
      x += Math.max(...some.map((b) => b.width)) + SPACE.x;
    }
    for (const b of boxes) for (const [id, p] of b.inner ?? []) at.set(id, { x: at.get(b.id)!.x + p.x, y: at.get(b.id)!.y + p.y });
    return { at, width: Math.max(0, x - SPACE.x), height };
  };
  for (const [id, p] of level(null, 0).at) places.set(id, p);
  const put = <T extends { id: string; x: number; y: number }>(all: T[]) => all.map((o) => ({ ...o, ...places.get(o.id) }));
  return { ...g, triggers: put(g.triggers), steps: put(g.steps) };
}

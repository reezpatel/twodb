// Changes of a graph. Each gives a new one and leaves the old one as it is, so undo only has to keep them.
import type { Does, Graph, Line, On, Step, Trigger } from "../api/kinetic.ts";

export type Kind = Does["kind"];
export const EMPTY: Graph = { triggers: [], steps: [], lines: [], notes: [] };
/** How far steps are apart. */
export const GAP = { x: 280, y: 130 };

export const stepOf = (g: Graph, id: string) => g.steps.find((s) => s.id === id);
/** The loops around a step, the innermost first. */
export function around(g: Graph, id: string): Step[] {
  const all: Step[] = [];
  for (let at = stepOf(g, id)?.inside; at && all.length < 50; ) {
    const loop = stepOf(g, at);
    if (!loop || all.includes(loop)) break;
    all.push(loop);
    at = loop.inside;
  }
  return all;
}
/** The names of the ways out. `null` is the usual one. */
export function waysOf(s: Step): (string | null)[] {
  const d = s.does;
  const own: (string | null)[] =
    d.kind === "if" ? ["true", "false"] : d.kind === "switch" ? [...d.cases.map((c) => c.name), "otherwise"] : d.kind === "approval" ? [null, "rejected", ...(d.seconds ? ["late"] : [])] : d.kind === "wait" && d.until.kind === "event" ? [null, "late"] : d.kind === "fail" ? [] : [null];
  return s.if_failed === "other_way" ? [...own, "failed"] : own;
}
/** Everything that is done before a step, the nearest first. Also what is before the loops around it. */
export function before(g: Graph, id: string): string[] {
  const found: string[] = [];
  let next = [id, ...around(g, id).map((l) => l.id)];
  while (next.length) {
    const now = g.lines.filter((l) => next.includes(l.to) && !found.includes(l.from) && l.from !== id).map((l) => l.from);
    next = [...new Set(now)];
    found.push(...next);
  }
  return found;
}

/** Letters, digits and `_`, and not there yet. */
export function freeName(g: Graph, wish: string, but?: string): string {
  let plain = wish.trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50) || "step";
  if (/^\d/.test(plain)) plain = `_${plain}`;
  const taken = new Set(g.steps.filter((s) => s.id !== but).map((s) => s.name));
  let name = plain;
  for (let n = 2; taken.has(name); n++) name = `${plain}_${n}`;
  return name;
}
function freeId(g: Graph): string {
  const taken = new Set([...g.steps, ...g.triggers, ...g.notes].map((s) => s.id));
  let id: string;
  do id = Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  while (taken.has(id));
  return id;
}

export interface Place {
  x?: number;
  y?: number;
  /** Behind this way of a step or trigger. */
  after?: { from: string; way: string | null };
  /** In the middle of a line. */
  on?: Line;
  /** The loop it is in. */
  inside?: string | null;
}
const same = (a: Line, b: Line) => a.from === b.from && a.to === b.to && (a.way ?? null) === (b.way ?? null);

export function addStep(g: Graph, does: Does, name: string, at: Place): { graph: Graph; id: string } {
  const id = freeId(g);
  const from = at.on?.from ?? at.after?.from;
  const way = at.on ? (at.on.way ?? null) : (at.after?.way ?? null);
  const source = from ? (stepOf(g, from) ?? g.triggers.find((t) => t.id === from)) : undefined;
  const inside = at.inside !== undefined ? at.inside : source && "inside" in source ? source.inside : null;
  const target = at.on ? stepOf(g, at.on.to) : undefined;
  let { x, y } = { x: at.x ?? 0, y: at.y ?? 0 };
  let steps = g.steps;
  if (at.x === undefined && source) {
    x = source.x + GAP.x;
    y = source.y;
    if (target && target.x < x + GAP.x) {
      // Everything behind it makes room.
      const behind = new Set(after(g, target.id));
      steps = steps.map((s) => (s.id === target.id || behind.has(s.id) ? { ...s, x: s.x + GAP.x } : s));
    }
    while (steps.some((s) => (s.inside ?? null) === (inside ?? null) && Math.abs(s.x - x) < GAP.x * 0.7 && Math.abs(s.y - y) < GAP.y * 0.7)) y += GAP.y;
  }
  const step: Step = { id, name: freeName(g, name), inside: inside ?? null, x, y, does, time_limit: null, tries: 0, if_failed: "stop" };
  let lines = g.lines;
  if (at.on) lines = lines.filter((l) => !same(l, at.on!));
  if (from) lines = [...lines, { from, way, to: id }];
  if (at.on && waysOf(step).length) lines = [...lines, { from: id, way: waysOf(step)[0]!, to: at.on.to }];
  return { graph: { ...g, steps: [...steps, step], lines }, id };
}
function after(g: Graph, id: string): string[] {
  const found: string[] = [];
  for (let next = [id]; next.length; ) {
    next = [...new Set(g.lines.filter((l) => next.includes(l.from) && !found.includes(l.to)).map((l) => l.to))];
    found.push(...next);
  }
  return found;
}
export function addTrigger(g: Graph, on: On): { graph: Graph; id: string } {
  const id = freeId(g);
  const y = g.triggers.length ? Math.max(...g.triggers.map((t) => t.y)) + GAP.y : 0;
  const x = g.triggers[0]?.x ?? (g.steps.length ? Math.min(...g.steps.map((s) => s.x)) - GAP.x : 0);
  // Another one starts the same.
  const lines = g.triggers[0] ? g.lines.filter((l) => l.from === g.triggers[0]!.id).map((l) => ({ ...l, from: id })) : [];
  return { graph: { ...g, triggers: [...g.triggers, { id, x, y, on } satisfies Trigger], lines: [...g.lines, ...lines] }, id };
}
export function addNote(g: Graph, x: number, y: number): { graph: Graph; id: string } {
  const id = freeId(g);
  return { graph: { ...g, notes: [...g.notes, { id, text: "", x, y, w: 240, h: 120 }] }, id };
}

/** Also what is inside of it. If there is one way in and one out, both are joined. */
export function remove(g: Graph, ids: string[]): Graph {
  const gone = new Set(ids);
  for (const s of g.steps) if (around(g, s.id).some((l) => gone.has(l.id))) gone.add(s.id);
  let lines = g.lines;
  if (ids.length === 1) {
    const [come, go] = [lines.filter((l) => l.to === ids[0]), lines.filter((l) => l.from === ids[0])];
    if (go.length === 1 && stepOf(g, ids[0]!)) lines = [...lines, ...come.map((l) => ({ ...l, to: go[0]!.to })).filter((n) => !lines.some((l) => same(l, n)))];
  }
  return { triggers: g.triggers.filter((t) => !gone.has(t.id)), steps: g.steps.filter((s) => !gone.has(s.id)), notes: g.notes.filter((n) => !gone.has(n.id)), lines: lines.filter((l) => !gone.has(l.from) && !gone.has(l.to)) };
}
export const removeLine = (g: Graph, line: Line): Graph => ({ ...g, lines: g.lines.filter((l) => !same(l, line)) });

/** Why two parts cannot be joined, or nothing. */
export function whyNot(g: Graph, line: Line): string | undefined {
  if (line.from === line.to || after(g, line.to).includes(line.from)) return "Lines cannot go in a circle. Use a loop to repeat something.";
  const to = stepOf(g, line.to);
  if (!to) return "Nothing leads to a trigger.";
  const from = stepOf(g, line.from);
  if ((from?.inside ?? null) !== (to.inside ?? null)) return "A line cannot go into a loop or out of it. The loop itself goes on when all rounds are over.";
  return undefined;
}
export const connect = (g: Graph, line: Line): Graph => (g.lines.some((l) => same(l, line)) || whyNot(g, line) ? g : { ...g, lines: [...g.lines, line] });

export function move(g: Graph, to: Record<string, { x: number; y: number }>): Graph {
  const at = <T extends { id: string; x: number; y: number }>(all: T[]) => all.map((o) => (to[o.id] ? { ...o, x: Math.round(to[o.id]!.x), y: Math.round(to[o.id]!.y) } : o));
  return { ...g, triggers: at(g.triggers), steps: at(g.steps), notes: at(g.notes) };
}
/** Dragged on the canvas, maybe into a loop or out of it. */
export function applyMoves(g: Graph, moves: readonly { id: string; x: number; y: number; inside?: string | null }[]): Graph {
  const to = new Map(moves.map((m) => [m.id, m]));
  const next = move(g, Object.fromEntries(moves.map((m) => [m.id, m])));
  return { ...next, steps: next.steps.map((s) => (to.get(s.id)?.inside === undefined ? s : { ...s, inside: to.get(s.id)!.inside! })) };
}
/** The same step once more, below it, without lines. */
export function copyStep(g: Graph, id: string): { graph: Graph; id: string } {
  const s = stepOf(g, id)!;
  const { graph, id: made } = addStep(g, s.does, s.name, { x: s.x, y: s.y + GAP.y, inside: s.inside });
  return { graph: changeStep(graph, made, { time_limit: s.time_limit, tries: s.tries, if_failed: s.if_failed }), id: made };
}
/** Lines of ways that do not exist any more go too. A new name is also changed in all expressions. */
export function changeStep(g: Graph, id: string, change: Partial<Step>): Graph {
  const old = stepOf(g, id);
  if (!old) return g;
  const step = { ...old, ...change };
  if (change.name !== undefined) step.name = freeName(g, change.name, id);
  const [was, now] = [waysOf(old), waysOf(step)];
  let lines = g.lines;
  // A case that got another name keeps its line.
  if (was.length === now.length) lines = lines.map((l) => (l.from === id && !now.includes(l.way ?? null) ? { ...l, way: now[was.indexOf(l.way ?? null)] ?? null } : l));
  lines = lines.filter((l) => l.from !== id || now.includes(l.way ?? null));
  let steps = g.steps.map((s) => (s.id === id ? step : s));
  if (step.name !== old.name) steps = steps.map((s) => ({ ...s, does: renameIn(s.does, old.name, step.name) }));
  return { ...g, steps, lines };
}
export const changeTrigger = (g: Graph, id: string, on: On): Graph => ({ ...g, triggers: g.triggers.map((t) => (t.id === id ? { ...t, on } : t)) });

/** `steps.old` in expressions. Code and commands have none. */
export function renameIn<T>(v: T, old: string, name: string): T {
  if (typeof v === "string")
    return (v.includes("{{") || !/\s/.test(v)) && v.includes(old)
      ? (v.replace(new RegExp(`\\b(steps|loops)(\\.${old}\\b|\\[(["'])${old}\\3\\])`, "g"), (_, all: string, how: string) => (how.startsWith(".") ? `${all}.${name}` : `${all}["${name}"]`)) as T)
      : v;
  if (Array.isArray(v)) return v.map((x) => renameIn(x, old, name)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "code" || k === "command" ? x : renameIn(x, old, name)])) as T;
  return v;
}

// What is different between two graphs, in words, for publishing.
import type { Graph, Line, Rules, Trigger } from "../api/kinetic.ts";

export interface Change {
  what: "new" | "changed" | "gone";
  name: string;
  /** Such as `url, tries`. */
  about?: string;
}
/** The same whatever the order of the fields is. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return (a ?? null) === (b ?? null);
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}
const differing = (a: object, b: object) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== "kind" && !same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])).map((k) => k.replaceAll("_", " "));

export function changesOf(a: { graph: Graph; rules: Rules } | undefined, b: { graph: Graph; rules: Rules }, nameOfTrigger: (t: Trigger) => string): Change[] {
  const out: Change[] = [];
  const [before, after] = [a?.graph ?? { triggers: [], steps: [], lines: [], notes: [] }, b.graph];
  for (const t of after.triggers) {
    const old = before.triggers.find((o) => o.id === t.id);
    if (!old) out.push({ what: "new", name: nameOfTrigger(t) });
    else if (!same(old.on, t.on)) out.push({ what: "changed", name: nameOfTrigger(t), about: differing(old.on, t.on).join(", ") });
  }
  for (const s of after.steps) {
    const old = before.steps.find((o) => o.id === s.id);
    if (!old) {
      out.push({ what: "new", name: s.name });
      continue;
    }
    const { x: _, y: __, does: d1, ...rest1 } = old;
    const { x: ___, y: ____, does: d2, ...rest2 } = s;
    const parts = [...(d1.kind === d2.kind ? differing(d1, d2) : ["kind"]), ...differing(rest1, rest2)];
    if (parts.length) out.push({ what: "changed", name: s.name, about: parts.join(", ") });
  }
  for (const t of before.triggers) if (!after.triggers.some((o) => o.id === t.id)) out.push({ what: "gone", name: nameOfTrigger(t) });
  for (const s of before.steps) if (!after.steps.some((o) => o.id === s.id)) out.push({ what: "gone", name: s.name });
  const key = (l: Line) => JSON.stringify([l.from, l.way ?? null, l.to]);
  const [x, y] = [new Set(before.lines.map(key)), new Set(after.lines.map(key))];
  // Those of new and deleted steps are clear.
  const known = (l: Line, g: Graph) => [l.from, l.to].every((id) => g.steps.some((s) => s.id === id) || g.triggers.some((t) => t.id === id));
  if (a && (after.lines.some((l) => !x.has(key(l)) && known(l, before)) || before.lines.some((l) => !y.has(key(l)) && known(l, after)))) out.push({ what: "changed", name: "Order of the steps" });
  if (a && !same(a.rules, b.rules)) out.push({ what: "changed", name: "Settings", about: differing(a.rules, b.rules).join(", ") });
  return out;
}

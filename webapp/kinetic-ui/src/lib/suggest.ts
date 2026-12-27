// What can be written into `{{ .. }}`: from the last run where there is one, otherwise from what a step is known to give.
import type { CatalogInfo, Graph, Trigger } from "../api/kinetic.ts";
import { around, before, stepOf } from "./graph.ts";

export interface Suggestion {
  path: string;
  /** Such as `text`, `number`, `list`. */
  kind: string;
  sample?: string;
}
type Schema = { type?: string | string[]; properties?: Record<string, Schema>; items?: Schema; anyOf?: Schema[]; enum?: unknown[] };
const DEPTH = 4;
const MOST = 400;
const KINDS: Record<string, string> = { string: "text", integer: "number", number: "number", boolean: "yes or no", array: "list", object: "fields" };

export const pathWith = (path: string, key: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`);

export function fromValue(path: string, v: unknown, depth = DEPTH, out: Suggestion[] = []): Suggestion[] {
  if (out.length >= MOST) return out;
  const kind = Array.isArray(v) ? "list" : v === null ? "nothing" : typeof v === "object" ? "fields" : (KINDS[typeof v] ?? typeof v);
  const text = typeof v === "string" ? v : JSON.stringify(v);
  out.push({ path, kind, sample: text === undefined ? undefined : text.length > 80 ? `${text.slice(0, 79)}\u2026` : text });
  if (depth <= 0 || v === null || typeof v !== "object") return out;
  if (Array.isArray(v)) return v.length ? fromValue(`${path}[0]`, v[0], depth - 1, out) : out;
  for (const [k, x] of Object.entries(v)) fromValue(pathWith(path, k), x, depth - 1, out);
  return out;
}
export function fromSchema(path: string, s: Schema | undefined, depth = DEPTH, out: Suggestion[] = []): Suggestion[] {
  if (out.length >= MOST) return out;
  const one = s?.anyOf?.find((o) => o.type !== "null") ?? s;
  const type = Array.isArray(one?.type) ? one.type.find((t) => t !== "null") : one?.type;
  out.push({ path, kind: KINDS[type ?? ""] ?? "any" });
  if (depth <= 0) return out;
  for (const [k, x] of Object.entries(one?.properties ?? {})) fromSchema(pathWith(path, k), x, depth - 1, out);
  if (one?.items) fromSchema(`${path}[0]`, one.items, depth - 1, out);
  return out;
}
export function schemaOfTrigger(t: Trigger, c: CatalogInfo): Schema | undefined {
  if (t.on.kind === "call") return (t.on.input ?? undefined) as Schema | undefined;
  if (t.on.kind === "event") return c.events.find((e) => t.on.kind === "event" && e.name === t.on.event)?.gives as Schema | undefined;
  const text: Schema = { type: "string" };
  return t.on.kind === "schedule" ? { type: "object", properties: { at: text } } : { type: "object", properties: { method: text, query: { type: "object" }, headers: { type: "object" }, body: {} } };
}
function schemaOfStep(g: Graph, id: string, c: CatalogInfo): Schema | undefined {
  const d = stepOf(g, id)?.does;
  const text: Schema = { type: "string" };
  switch (d?.kind) {
    case "action":
      return c.actions.find((a) => a.name === d.action)?.gives as Schema | undefined;
    case "http":
      return { type: "object", properties: { status: { type: "integer" }, headers: { type: "object" }, body: {} } };
    case "approval":
      return { type: "object", properties: { yes: { type: "boolean" }, note: text, by: text } };
    case "command":
      return { type: "object", properties: { code: { type: "integer" }, output: text } };
    case "ask":
    case "agent":
      return (d.answer ?? text) as Schema;
    case "for_each":
    case "merge":
      return d.kind === "merge" && d.how === "together" ? { type: "object" } : { type: "array" };
    case "if":
      return { type: "boolean" };
    default:
      return undefined;
  }
}
/** For the condition of a trigger. */
export function suggestionsForTrigger(t: Trigger, c: CatalogInfo, values: Record<string, unknown>): Suggestion[] {
  return [...(t.id in values ? fromValue("trigger", values[t.id]) : fromSchema("trigger", schemaOfTrigger(t, c))), { path: "now", kind: "time" }];
}
/** `values`: what the trigger and the steps gave last, by their ids. `within`: for the result of each round of the loop `id`. */
export function suggestionsFor(g: Graph, id: string, c: CatalogInfo, values: Record<string, unknown>, within = false): Suggestion[] {
  const out: Suggestion[] = [];
  const known = before(g, id);
  const add = (path: string, of: string, schema: Schema | undefined) => (of in values ? fromValue(path, values[of]) : fromSchema(path, schema));
  const loops = around(g, id);
  // The result of a round: the loop itself counts, and all that is in it.
  if (within) {
    loops.unshift(stepOf(g, id)!);
    known.unshift(...g.steps.filter((s) => s.inside === id).map((s) => s.id));
  }
  if (loops.length) {
    out.push({ path: "entry", kind: "any" }, { path: "round", kind: "number" });
    for (const l of loops.slice(1)) out.push({ path: `loops.${l.name}.entry`, kind: "any" });
  }
  for (const s of known) if (stepOf(g, s)) out.push(...add(`steps.${stepOf(g, s)!.name}`, s, schemaOfStep(g, s, c)));
  const triggers = g.triggers.filter((t) => known.includes(t.id));
  const from = triggers.find((t) => t.id in values) ?? triggers[0];
  if (from) out.push(...add("trigger", from.id, schemaOfTrigger(from, c)));
  out.push({ path: "now", kind: "time" }, { path: "run.id", kind: "text" }, { path: "run.workflow.name", kind: "text" });
  const seen = new Set<string>();
  return out.filter((s) => !seen.has(s.path) && seen.add(s.path));
}

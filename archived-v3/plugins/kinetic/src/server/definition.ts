import type { WorkflowDefinition, WorkflowNode } from "./domain.js";

/** Ported verbatim from apps/twoloop/src/definition.ts (pure, unit-tested). */

export function validateDefinition(def: WorkflowDefinition): string[] {
  const errors: string[] = [];
  if (!def || !Array.isArray(def.nodes) || !Array.isArray(def.edges)) return ["Definition needs nodes and edges"];
  const ids = new Set<string>(),
    keys = new Set<string>();
  for (const n of def.nodes) {
    if (!n.id || ids.has(n.id)) errors.push(`Duplicate or missing node id: ${n.id || "(empty)"}`);
    if (!/^[a-zA-Z_][\w-]*$/.test(n.key ?? "") || keys.has(n.key)) errors.push(`Node keys must be unique identifiers: ${n.key || "(empty)"}`);
    ids.add(n.id);
    keys.add(n.key);
    if (!["trigger", "script", "agent", "connector", "subworkflow", "output"].includes(n.type)) errors.push(`${n.name || n.id}: unsupported type`);
    if (n.type === "script" && typeof n.config?.code !== "string") errors.push(`${n.name}: script code is required`);
    if (n.type === "agent" && (!n.config?.agentId || typeof n.config?.prompt !== "string")) errors.push(`${n.name}: agent and prompt are required`);
    if (n.type === "connector" && (!n.config?.instanceId || !n.config?.command)) errors.push(`${n.name}: connector instance and command are required`);
    if (n.type === "subworkflow" && !n.config?.workflowId) errors.push(`${n.name}: subworkflow is required`);
  }
  const triggers = def.nodes.filter((n) => n.type === "trigger");
  if (triggers.length !== 1) errors.push("Workflow must have exactly one trigger");
  for (const e of def.edges) if (!ids.has(e.source) || !ids.has(e.target)) errors.push("Edge references a missing node");
  const state = new Map<string, number>();
  const visit = (id: string) => {
    if (state.get(id) === 1) {
      errors.push("Workflow graph contains a cycle");
      return;
    }
    if (state.get(id) === 2) return;
    state.set(id, 1);
    for (const e of def.edges.filter((e) => e.source === id)) visit(e.target);
    state.set(id, 2);
  };
  for (const n of def.nodes) visit(n.id);
  for (const n of def.nodes.filter((n) => n.type !== "trigger"))
    if (!def.edges.some((e) => e.target === n.id)) errors.push(`${n.name}: step has no incoming connection`);
  return [...new Set(errors)];
}

export function topologicalNodes(def: WorkflowDefinition): WorkflowNode[] {
  const depth = new Map<string, number>();
  const get = (id: string): number => {
    if (depth.has(id)) return depth.get(id)!;
    const incoming = def.edges.filter((e) => e.target === id);
    const d = incoming.length ? Math.max(...incoming.map((e) => get(e.source))) + 1 : 0;
    depth.set(id, d);
    return d;
  };
  return [...def.nodes].sort((a, b) => get(a.id) - get(b.id));
}

/** Safe JSON mapping: literals, {{ $trigger.x }}, {{ $nodes.key.output.x }}, {{ $input.x }}. */
export function resolveMapping(
  value: unknown,
  context: { trigger: unknown; input: unknown; nodes: Record<string, { output: unknown }>; execution: unknown },
): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveMapping(v, context));
  if (value && typeof value === "object") {
    if ("kind" in value && (value as any).kind === "literal") return (value as any).value;
    if ("kind" in value && (value as any).kind === "ref") return getPath(context, (value as any).path);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveMapping(v, context)]));
  }
  if (typeof value !== "string") return value;
  // Agent prompts and text fields may use ${nodeKey.path.to.value}; node keys
  // address the nested workflow variable registry (node key → output object).
  const text: string = value;
  const interpolated = text.replace(/\$\{\s*([\w-]+)((?:\.[\w$-]+)+)\s*\}/g, (_: string, key: string, path: string) => {
    const v = getPath(context.nodes, [key, "output", ...path.slice(1).split(".")]);
    return typeof v === "string" ? v : JSON.stringify(v ?? null);
  });
  const exact = interpolated.match(/^\{\{\s*([^}]+?)\s*\}\}$/);
  if (exact) return resolveRef(exact[1]!, context);
  return interpolated.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, ref) => {
    const v = resolveRef(ref, context);
    return typeof v === "string" ? v : JSON.stringify(v ?? null);
  });
}

function resolveRef(ref: string, context: any): unknown {
  const parts = ref.replace(/^\$/, "").split(".").filter(Boolean);
  if (["__proto__", "prototype", "constructor"].some((p) => parts.includes(p))) throw new Error("Unsafe mapping path");
  if (!["trigger", "nodes", "input", "execution"].includes(parts[0])) throw new Error(`Unknown mapping root: ${parts[0]}`);
  return getPath(context, parts);
}
function getPath(value: any, parts: string[]): unknown {
  let out = value;
  for (const p of parts) {
    if (out === null || out === undefined || typeof out !== "object") throw new Error(`Mapping path not found at ${p}`);
    out = out[p];
  }
  return out;
}

/** Small JSON-schema subset for workflow contracts: object/array/scalar, required and enum. */
export function validateJson(value: unknown, schema: any, path = "output"): string[] {
  if (!schema || typeof schema !== "object") return [];
  const errors: string[] = [];
  if (schema.enum && !schema.enum.some((v: unknown) => JSON.stringify(v) === JSON.stringify(value))) errors.push(`${path} is not an allowed value`);
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (types.length && !types.includes(actual) && !(types.includes("integer") && actual === "number" && Number.isInteger(value)))
    errors.push(`${path} must be ${types.join(" or ")}`);
  if (schema.required && actual === "object") for (const key of schema.required) if (!(key in (value as object))) errors.push(`${path}.${key} is required`);
  if (schema.properties && actual === "object")
    for (const [key, child] of Object.entries(schema.properties))
      if (key in (value as object)) errors.push(...validateJson((value as any)[key], child, `${path}.${key}`));
  if (schema.items && actual === "array") (value as unknown[]).forEach((v, i) => errors.push(...validateJson(v, schema.items, `${path}[${i}]`)));
  return errors;
}

/** Five-field cron expression match in a timezone (minute hour day month weekday).
 *  Standard syntax: `*`, lists (`,`), ranges (`-`), steps (`/`), and day names (Sun–Sat, 0–7, 7=Sun). */
export function cronMatches(expression: string, date: Date, timezone: string): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    minute: "numeric",
    hour: "numeric",
    day: "numeric",
    month: "numeric",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const values = [
    Number(get("minute")),
    Number(get("hour")),
    Number(get("day")),
    Number(get("month")),
    ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
  ];
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return fields.every((field, i) =>
    field.split(",").some((part) => {
      const [range, stepRaw] = part.split("/");
      const step = Number(stepRaw ?? 1);
      if (!Number.isInteger(step) || step < 1) return false;
      if (range === "*") return values[i]! % step === 0;
      // Day names (weekday field): Mon, Fri-Wed (wrap-around), Sun-Sat/2
      if (i === 4 && range && /(?:sun|mon|tue|wed|thu|fri|sat)/i.test(range)) {
        const [aRaw, bRaw] = range.split("-") as [string, string | undefined];
        const nameIndex = (name: string) => ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(name.trim().toLowerCase());
        const a = nameIndex(aRaw),
          b = bRaw === undefined ? a : nameIndex(bRaw);
        if (a < 0 || b < 0) return false;
        const wrapped = b < a;
        const within = wrapped ? values[4]! >= a || values[4]! <= b : values[4]! >= a && values[4]! <= b;
        return within && (values[4]! - a + (wrapped ? 7 : 0)) % step === 0;
      }
      const [aRaw, bRaw] = range!.split("-");
      const a = Number(aRaw);
      const b = bRaw === undefined ? a : Number(bRaw);
      if (!Number.isInteger(a) || !Number.isInteger(b)) return false;
      // Weekday field: 7 also means Sunday (standard cron); wrap-around ranges (5-1 = Fri..Mon).
      if (i === 4) {
        const value = values[4]!;
        const norm = (n: number) => (n === 7 ? 0 : n);
        const from = norm(a),
          to = norm(b);
        if (to < from) return (value >= from || value <= to) && ((value - from + 7) % 7) % step === 0;
        return value >= from && value <= to && (value - from) % step === 0;
      }
      return values[i]! >= a && values[i]! <= b && (values[i]! - a) % step === 0;
    }),
  );
}

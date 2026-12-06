import type { WorkflowDefinition, WorkflowNode } from "./types.js";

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

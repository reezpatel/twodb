import type { WorkflowDefinition, WorkflowNode } from "./kinetic-client";

export interface VariableItem {
  path: string;
  label: string;
  type: string;
  description?: string;
}

export function upstreamNodes(definition: WorkflowDefinition, nodeId: string): WorkflowNode[] {
  const reachable = new Set<string>();
  const visit = (id: string) => {
    for (const edge of definition.edges.filter((e) => e.target === id))
      if (!reachable.has(edge.source)) {
        reachable.add(edge.source);
        visit(edge.source);
      }
  };
  visit(nodeId);
  return definition.nodes.filter((n) => reachable.has(n.id));
}

export function variablesFor(definition: WorkflowDefinition, node: WorkflowNode): VariableItem[] {
  const out: VariableItem[] = [];
  for (const upstream of upstreamNodes(definition, node.id)) {
    if (upstream.type === "trigger") {
      out.push({ path: `{{ $trigger }}`, label: `${upstream.key} · entire trigger`, type: "object" });
      for (const item of schemaVariables(upstream.outputSchema, `{{ $trigger`, upstream.key)) out.push(item);
      continue;
    }
    out.push({ path: `{{ $nodes.${upstream.key}.output }}`, label: `${upstream.key} · entire output`, type: upstream.outputSchema?.type ?? "any" });
    out.push(...schemaVariables(upstream.outputSchema, `{{ $nodes.${upstream.key}.output`, upstream.key));
  }
  return out;
}

function schemaVariables(schema: any, prefix: string, nodeKey: string): VariableItem[] {
  if (!schema || schema.type !== "object") return [];
  return Object.entries(schema.properties ?? {}).flatMap(([key, child]: [string, any]) => {
    const path = `${prefix}.${key}`;
    const current: VariableItem = { path: `${path} }}`, label: `${nodeKey}.${key}`, type: child.type ?? "any", description: child.description };
    return child.type === "object" ? [current, ...schemaVariables(child, path, `${nodeKey}.${key}`)] : [current];
  });
}

export function promptSyntax(mapping: string): string {
  const exact = mapping.match(/^\{\{\s*\$nodes\.([\w-]+)\.output((?:\.[\w$-]+)*)\s*\}\}$/);
  return exact ? `\${${exact[1]}${exact[2]}}` : mapping;
}

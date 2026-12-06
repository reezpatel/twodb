import { useRef } from "react";
import type { Workflow, WorkflowNode } from "../lib/kinetic-client";
import type { EditorMetadata } from "../lib/kinetic-client";
import { ConnectorParams } from "./ConnectorParams";
import { AgentTools } from "./AgentTools";
import { VariablePicker } from "./VariablePicker";
import { SchemaDesigner } from "./SchemaDesigner";
import { variablesFor } from "../lib/variables";

const input = "mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent";
const label = "text-xs font-medium text-ink-muted";

export function NodeConfig({
  node,
  definition,
  workflows,
  metadata,
  onChange,
}: {
  node: WorkflowNode;
  definition: any;
  workflows: Workflow[];
  metadata: EditorMetadata | null;
  onChange: (n: WorkflowNode) => void;
}) {
  const config = (key: string, value: any) => onChange({ ...node, config: { ...node.config, [key]: value } });
  const instances = Array.isArray(metadata?.instances) ? metadata.instances : [];
  const agents = Array.isArray(metadata?.agents) ? metadata.agents : [];
  const instance = instances.find((i) => i.id === node.config.instanceId);
  const command = instance?.commands?.find((c) => c.name === node.config.command);
  const agent = agents.find((a) => a.id === node.config.agentId);
  const variables = variablesFor(definition, node);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const insertPromptVariable = (mapping: string) => {
    const match = mapping.match(/^\{\{ \$nodes\.([\w-]+)\.output((?:\.[\w$-]+)*) \}\}$/);
    const insertion = match ? `\${${match[1]}${match[2]}}` : mapping;
    const el = promptRef.current,
      start = el?.selectionStart ?? (node.config.prompt ?? "").length,
      end = el?.selectionEnd ?? start;
    config("prompt", `${(node.config.prompt ?? "").slice(0, start)}${insertion}${(node.config.prompt ?? "").slice(end)}`);
  };
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line p-4">
        <h2 className="font-medium">Configure step</h2>
        <p className="text-xs capitalize text-ink-muted">{node.type}</p>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <label className="block">
          <span className={label}>Name</span>
          <input className={input} value={node.name} onChange={(e) => onChange({ ...node, name: e.target.value })} />
        </label>
        <label className="block">
          <span className={label}>Node key</span>
          <input className={input} value={node.key} onChange={(e) => onChange({ ...node, key: e.target.value })} />
        </label>
        {node.type === "trigger" && (
          <>
            <label className="block">
              <span className={label}>Trigger</span>
              <select className={input} value={node.config.kind} onChange={(e) => config("kind", e.target.value)}>
                <option value="manual">Manual</option>
                <option value="cron">Cron</option>
                <option value="webhook">Webhook</option>
                <option value="connector_event">Connector event queue</option>
              </select>
            </label>
            {node.config.kind === "cron" && (
              <>
                <Field label="Cron expression" value={node.config.expression ?? "*/5 * * * *"} onChange={(v: any) => config("expression", v)} />
                <Field label="Timezone" value={node.config.timezone ?? "UTC"} onChange={(v: any) => config("timezone", v)} />
              </>
            )}
            {node.config.kind === "webhook" && (
              <>
                <Field label="Public ID" value={node.config.publicId ?? node.id} onChange={(v: any) => config("publicId", v)} />
                <Field label="Secret (optional)" value={node.config.secret ?? ""} onChange={(v: any) => config("secret", v)} />
                <p className="text-xs text-ink-muted">POST /apps/kinetic/hooks/{node.config.publicId ?? node.id} with x-webhook-secret</p>
              </>
            )}
            {node.config.kind === "connector_event" && (
              <ConnectorSelect instances={instances} value={node.config.instanceId} onChange={(v: any) => config("instanceId", v)} />
            )}
            {node.config.kind === "connector_event" && (
              <>
                <Field label="Event filter (optional)" value={node.config.event ?? ""} onChange={(v: any) => config("event", v)} />
                <Field
                  label="Queue name"
                  value={node.config.queueName ?? `kinetic_${node.id.replace(/[^\w-]/g, "")}`}
                  onChange={(v: any) => config("queueName", v)}
                />
              </>
            )}
          </>
        )}
        {node.type === "script" && (
          <label className="block">
            <span className={label}>JavaScript</span>
            <textarea
              className={`${input} min-h-72 font-mono text-xs`}
              spellCheck={false}
              value={node.config.code ?? ""}
              onChange={(e) => config("code", e.target.value)}
              placeholder={"function main(input) {\n  return { ...input, processed: true };\n}"}
            />
            <p className="mt-1 text-xs text-ink-muted">Define main(input, {"{ trigger, context }"}) and return one JSON value. Runs on a Dispatch runner.</p>
          </label>
        )}
        {node.type === "agent" && (
          <>
            <label className="block">
              <span className={label}>Custom agent</span>
              <select className={input} value={node.config.agentId ?? ""} onChange={(e) => config("agentId", e.target.value)}>
                <option value="">Select agent…</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.type}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="flex items-center justify-between">
                <span className={label}>Prompt</span>
                <VariablePicker variables={variables} prompt onPick={insertPromptVariable} />
              </span>
              <textarea
                ref={promptRef}
                className={`${input} min-h-40`}
                value={node.config.prompt ?? ""}
                onChange={(e) => config("prompt", e.target.value)}
                placeholder="Process ${previous_node.field} and finish with get_result."
              />
            </label>
            {agent && (
              <div className="rounded-lg bg-stone/50 p-3 text-xs">
                <div className="font-medium">{agent.description || agent.type}</div>
                <dl className="mt-2 space-y-1 text-ink-muted">
                  <div>
                    <dt className="inline">Model: </dt>
                    <dd className="inline font-mono">{agent.model || "Not configured"}</dd>
                  </div>
                  <div>
                    <dt className="inline">Runtime: </dt>
                    <dd className="inline font-mono">
                      {agent.runner || "Not configured"}
                      {agent.directory ? `:${agent.directory}` : ""}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
            <AgentTools
              catalog={metadata?.tools ?? []}
              inherited={agent?.tools ?? []}
              value={node.config.tools}
              onChange={(tools: string[] | undefined) => config("tools", tools)}
            />
          </>
        )}
        {node.type === "connector" && (
          <>
            <ConnectorSelect
              instances={instances}
              value={node.config.instanceId}
              onChange={(v: any) => onChange({ ...node, config: { ...node.config, instanceId: v, command: "" } })}
            />
            <label className="block">
              <span className={label}>Tool</span>
              <select className={input} value={node.config.command ?? ""} onChange={(e) => config("command", e.target.value)}>
                <option value="">Select tool…</option>
                {(instance?.commands ?? []).map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <ConnectorParams command={command} variables={variables} value={node.config.params ?? {}} onChange={(v: any) => config("params", v)} />
          </>
        )}
        {node.type === "subworkflow" && (
          <>
            <label className="block">
              <span className={label}>Published workflow</span>
              <select className={input} value={node.config.workflowId ?? ""} onChange={(e) => config("workflowId", e.target.value)}>
                <option value="">Select workflow…</option>
                {workflows
                  .filter((w) => w.publishedVersion)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · v{w.publishedVersion}
                    </option>
                  ))}
              </select>
            </label>
            <JsonField label="Input mapping" value={node.config.input ?? {}} onChange={(v: any) => config("input", v)} />
          </>
        )}
        {node.type !== "trigger" && (
          <JsonField label="Resolved input mapping" value={node.input ?? {}} onChange={(v: any) => onChange({ ...node, input: v })} />
        )}
        <SchemaDesigner value={node.outputSchema} onChange={(schema: any) => onChange({ ...node, outputSchema: schema })} />
        {node.type !== "trigger" && (
          <Field label="Timeout (ms)" type="number" value={node.timeoutMs ?? 60000} onChange={(v: any) => onChange({ ...node, timeoutMs: Number(v) })} />
        )}
      </div>
    </div>
  );
}

function ConnectorSelect({ instances, value, onChange }: any) {
  return (
    <label className="block">
      <span className={label}>Connector instance</span>
      <select className={input} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">Select instance…</option>
        {instances.map((i: any) => (
          <option key={i.id} value={i.id}>
            {i.name} · {i.templateId}
          </option>
        ))}
      </select>
    </label>
  );
}

function Field({ label: title, value, onChange, type = "text" }: any) {
  return (
    <label className="block">
      <span className={label}>{title}</span>
      <input type={type} className={input} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function JsonField({ label: title, value, onChange }: any) {
  return (
    <label className="block">
      <span className={label}>{title}</span>
      <textarea
        className={`${input} min-h-24 font-mono text-xs`}
        defaultValue={JSON.stringify(value, null, 2)}
        key={JSON.stringify(value)}
        onBlur={(e) => {
          try {
            onChange(JSON.parse(e.target.value));
            e.target.setCustomValidity("");
          } catch {
            e.target.setCustomValidity("Invalid JSON");
            e.target.reportValidity();
          }
        }}
      />
      <p className="mt-1 text-[11px] text-ink-muted">JSON; references like {"{{ $nodes.trigger.output.payload }}"}</p>
    </label>
  );
}

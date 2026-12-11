import { useRef } from "react";
import {
  AgentToolsPicker,
  ConnectorParamsForm,
  Field,
  InfoCard,
  Input,
  JsonEditor,
  NodeConfigPanel,
  SchemaDesigner,
  Select,
  Text,
  Textarea,
  VariablePicker,
} from "@twodb/blocks";
import type { EditorMetadata, Workflow, WorkflowNode } from "../lib/kinetic-client";
import { variablesFor } from "../lib/variables";

type Instance = { id: string; name: string; templateId: string };

function ConnectorSelect({ instances, value, onChange }: { instances: Instance[]; value: string | undefined; onChange: (v: string) => void }) {
  return (
    <Field label="Connector instance" size="sm">
      <Select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">Select instance…</option>
        {instances.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name} · {i.templateId}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function TextField({ label, value, onChange, type = "text" }: { label: string; value: string | number; onChange: (v: string) => void; type?: string }) {
  return (
    <Field label={label} size="sm">
      <Input type={type} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

const PROMPT_REF = /^\{\{ \$nodes\.([\w-]+)\.output((?:\.[\w$-]+)*) \}\}$/;
const asPromptRef = (path: string) => path.replace(PROMPT_REF, (_, key, rest) => `\${${key}${rest}}`);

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
  const instances = (Array.isArray(metadata?.instances) ? metadata.instances : []) as Instance[] & any[];
  const agents = Array.isArray(metadata?.agents) ? metadata.agents : [];
  const instance = instances.find((i: any) => i.id === node.config.instanceId) as any;
  const command = instance?.commands?.find((c: any) => c.name === node.config.command);
  const agent = agents.find((a) => a.id === node.config.agentId);
  const variables = variablesFor(definition, node);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const insertPromptVariable = (mapping: string) => {
    const insertion = asPromptRef(mapping);
    const prompt: string = node.config.prompt ?? "";
    const el = promptRef.current;
    const start = el?.selectionStart ?? prompt.length;
    const end = el?.selectionEnd ?? start;
    config("prompt", `${prompt.slice(0, start)}${insertion}${prompt.slice(end)}`);
  };
  return (
    <NodeConfigPanel kind={node.type}>
      <TextField label="Name" value={node.name} onChange={(v) => onChange({ ...node, name: v })} />
      <TextField label="Node key" value={node.key} onChange={(v) => onChange({ ...node, key: v })} />

      {node.type === "trigger" && (
        <>
          <Field label="Trigger" size="sm">
            <Select value={node.config.kind} onChange={(e) => config("kind", e.target.value)}>
              <option value="manual">Manual</option>
              <option value="cron">Cron</option>
              <option value="webhook">Webhook</option>
              <option value="connector_event">Connector event queue</option>
            </Select>
          </Field>
          {node.config.kind === "cron" && (
            <>
              <TextField label="Cron expression" value={node.config.expression ?? "*/5 * * * *"} onChange={(v) => config("expression", v)} />
              <TextField label="Timezone" value={node.config.timezone ?? "UTC"} onChange={(v) => config("timezone", v)} />
            </>
          )}
          {node.config.kind === "webhook" && (
            <>
              <TextField label="Public ID" value={node.config.publicId ?? node.id} onChange={(v) => config("publicId", v)} />
              <TextField label="Secret (optional)" value={node.config.secret ?? ""} onChange={(v) => config("secret", v)} />
              <Text variant="caption">POST /apps/kinetic/hooks/{node.config.publicId ?? node.id} with x-webhook-secret</Text>
            </>
          )}
          {node.config.kind === "connector_event" && (
            <>
              <ConnectorSelect instances={instances} value={node.config.instanceId} onChange={(v) => config("instanceId", v)} />
              <TextField label="Event filter (optional)" value={node.config.event ?? ""} onChange={(v) => config("event", v)} />
              <TextField label="Queue name" value={node.config.queueName ?? `kinetic_${node.id.replace(/[^\w-]/g, "")}`} onChange={(v) => config("queueName", v)} />
            </>
          )}
        </>
      )}

      {node.type === "script" && (
        <Field
          label="JavaScript"
          size="sm"
          hint={<>Define main(input, {"{ trigger, context }"}) and return one JSON value. Runs on a Dispatch runner.</>}
        >
          <Textarea
            font="mono"
            height="lg"
            spellCheck={false}
            value={node.config.code ?? ""}
            onChange={(e) => config("code", e.target.value)}
            placeholder={"function main(input) {\n  return { ...input, processed: true };\n}"}
          />
        </Field>
      )}

      {node.type === "agent" && (
        <>
          <Field label="Custom agent" size="sm">
            <Select value={node.config.agentId ?? ""} onChange={(e) => config("agentId", e.target.value)}>
              <option value="">Select agent…</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.type}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Prompt" size="sm" action={<VariablePicker variables={variables} formatPath={asPromptRef} onPick={insertPromptVariable} />}>
            <Textarea
              ref={promptRef}
              height="md"
              value={node.config.prompt ?? ""}
              onChange={(e) => config("prompt", e.target.value)}
              placeholder="Process ${previous_node.field} and finish with get_result."
            />
          </Field>
          {agent && (
            <InfoCard
              title={agent.description || agent.type}
              rows={[
                { label: "Model", value: agent.model || "Not configured" },
                { label: "Runtime", value: `${agent.runner || "Not configured"}${agent.directory ? `:${agent.directory}` : ""}` },
              ]}
            />
          )}
          <AgentToolsPicker
            catalog={metadata?.tools ?? []}
            inherited={agent?.tools ?? []}
            value={node.config.tools}
            onChange={(tools) => config("tools", tools)}
          />
        </>
      )}

      {node.type === "connector" && (
        <>
          <ConnectorSelect
            instances={instances}
            value={node.config.instanceId}
            onChange={(v) => onChange({ ...node, config: { ...node.config, instanceId: v, command: "" } })}
          />
          <Field label="Tool" size="sm">
            <Select value={node.config.command ?? ""} onChange={(e) => config("command", e.target.value)}>
              <option value="">Select tool…</option>
              {((instance?.commands ?? []) as { name: string }[]).map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <ConnectorParamsForm
            params={command?.params ?? (command ? {} : undefined)}
            commandName={command?.name}
            variables={variables}
            value={node.config.params ?? {}}
            onChange={(v) => config("params", v)}
          />
        </>
      )}

      {node.type === "subworkflow" && (
        <>
          <Field label="Published workflow" size="sm">
            <Select value={node.config.workflowId ?? ""} onChange={(e) => config("workflowId", e.target.value)}>
              <option value="">Select workflow…</option>
              {workflows
                .filter((w) => w.publishedVersion)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} · v{w.publishedVersion}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Input mapping" size="sm" hint={<>JSON; references like {"{{ $nodes.trigger.output.payload }}"}</>}>
            <JsonEditor height="sm" value={node.config.input ?? {}} onChange={(v) => config("input", v)} />
          </Field>
        </>
      )}

      {node.type !== "trigger" && (
        <Field label="Resolved input mapping" size="sm" hint={<>JSON; references like {"{{ $nodes.trigger.output.payload }}"}</>}>
          <JsonEditor height="sm" value={node.input ?? {}} onChange={(v) => onChange({ ...node, input: v })} />
        </Field>
      )}
      <SchemaDesigner value={node.outputSchema} onChange={(schema) => onChange({ ...node, outputSchema: schema })} />
      {node.type !== "trigger" && <TextField label="Timeout (ms)" type="number" value={node.timeoutMs ?? 60000} onChange={(v) => onChange({ ...node, timeoutMs: Number(v) })} />}
    </NodeConfigPanel>
  );
}

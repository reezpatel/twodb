import { useRef } from "react";
import {
  AgentToolsPicker,
  Button,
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
      <Select value={value ?? ""} onValueChange={(v) => onChange(v)} options={[{ value: "", label: "Select instance…" }, ...instances.map((i) => ({ value: i.id, label: `${i.name} · ${i.templateId}` }))]} />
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
  onConfigureAgent,
  onCreateAgent,
}: {
  /** Opens the agent dialog for an existing agent. */
  onConfigureAgent?: (agentId: string) => void;
  /** Creates a new automation agent, resolves to its id (and the node then points at it). */
  onCreateAgent?: () => Promise<void> | void;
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
            <Select value={node.config.kind} onValueChange={(v) => config("kind", v)} options={[{ value: "manual", label: "Manual" }, { value: "cron", label: "Cron" }, { value: "webhook", label: "Webhook" }, { value: "connector_event", label: "Connector event queue" }]} />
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
          <Field label="Agent" size="sm">
            <Select
              searchable
              value={node.config.agentId ?? ""}
              onValueChange={(v) => config("agentId", v)}
              options={[
                { value: "", label: "Select agent…" },
                ...(agents.some((a) => a.type === "automation")
                  ? [
                      { label: "Automation", options: agents.filter((a) => a.type === "automation").map((a) => ({ value: a.id, label: a.name, description: a.description ?? undefined })) },
                      { label: "Other agents", options: agents.filter((a) => a.type !== "automation").map((a) => ({ value: a.id, label: `${a.name} · ${a.type}` })) },
                    ]
                  : agents.map((a) => ({ value: a.id, label: `${a.name} · ${a.type}` }))),
              ]}
            />
          </Field>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" disabled={!node.config.agentId} onClick={() => node.config.agentId && onConfigureAgent?.(node.config.agentId)}>
              Configure agent
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void onCreateAgent?.()}>
              New automation agent
            </Button>
          </div>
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
            <Select value={node.config.command ?? ""} onValueChange={(v) => config("command", v)} options={[{ value: "", label: "Select tool…" }, ...((instance?.commands ?? []) as { name: string }[]).map((c) => ({ value: c.name, label: c.name }))]} />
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
            <Select value={node.config.workflowId ?? ""} onValueChange={(v) => config("workflowId", v)} options={[{ value: "", label: "Select workflow…" }, ...workflows.filter((w) => w.publishedVersion).map((w) => ({ value: w.id, label: `${w.name} · v${w.publishedVersion}` }))]} />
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

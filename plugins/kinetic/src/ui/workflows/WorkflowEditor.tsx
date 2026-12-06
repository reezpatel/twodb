import { useCallback, useEffect, useMemo, useState } from "react";
import { addEdge, Background, Controls, MiniMap, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowLeft, Bot, Braces, GitBranch, Play, Save, Send, Unplug, Workflow as WorkflowIcon } from "lucide-react";
import type { Execution, Space, Workflow, WorkflowDefinition, WorkflowNode } from "../lib/kinetic-client";
import type { EditorMetadata } from "../lib/kinetic-client";
import { WorkflowNodeCard } from "./WorkflowNodeCard";
import { NodeConfig } from "./NodeConfig";

const nodeTypes = { workflow: WorkflowNodeCard };

export function WorkflowEditor({
  workflow,
  spaces,
  workflows,
  metadata,
  onBack,
  onChange,
  onExecution,
  client,
}: {
  workflow: Workflow;
  spaces: Space[];
  workflows: Workflow[];
  metadata: EditorMetadata | null;
  onBack: () => void;
  onChange: (w: Workflow) => void;
  onExecution: (e: Execution) => void;
  client: import("../lib/kinetic-client").KineticClient;
}) {
  const [definition, setDefinition] = useState<WorkflowDefinition>(workflow.definition),
    [name, setName] = useState(workflow.name),
    [spaceId, setSpaceId] = useState(workflow.spaceId);
  const [selectedId, setSelectedId] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]),
    [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  useEffect(() => {
    setNodes(definition.nodes.map((n) => ({ id: n.id, type: "workflow", position: n.position, data: { ...n } })));
    setEdges(definition.edges);
  }, [definition, setNodes, setEdges]);
  useEffect(() => {
    if (metadata) return;
    void client
      .metadata()
      .then((m) => setMetadataState(m))
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  const [metadataState, setMetadataState] = useState<EditorMetadata | null>(metadata);
  const currentMetadata = metadataState ?? metadata;
  const selected = definition.nodes.find((n) => n.id === selectedId);
  const updateDefinition = (fn: (d: WorkflowDefinition) => WorkflowDefinition) => setDefinition((d) => fn(d));
  const onConnect = useCallback(
    (c: Connection) => {
      setEdges((eds) => addEdge(c, eds));
      updateDefinition((d) => ({ ...d, edges: [...d.edges, { id: crypto.randomUUID(), source: c.source, target: c.target }] }));
    },
    [setEdges],
  );
  const addNode = (type: WorkflowNode["type"]) => {
    const id = crypto.randomUUID(),
      key = `${type}_${definition.nodes.length}`;
    const defaults: any = {
      script: { code: "function main(input) {\n  return { input, processed: true };\n}" },
      agent: { agentId: "", prompt: "Process the supplied input and return JSON." },
      connector: { instanceId: "", command: "", params: {} },
      subworkflow: { workflowId: "", input: {} },
      output: {},
    };
    const n: WorkflowNode = { id, key, name: `New ${type}`, type, position: { x: 360, y: 100 + definition.nodes.length * 80 }, config: defaults[type] ?? {} };
    updateDefinition((d) => ({ ...d, nodes: [...d.nodes, n] }));
    setSelectedId(id);
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const positioned = { ...definition, nodes: definition.nodes.map((n) => ({ ...n, position: nodes.find((x) => x.id === n.id)?.position ?? n.position })) };
      const w = await client.update(workflow.id, { name, spaceId, definition: positioned });
      setDefinition(w.definition);
      onChange(w);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const publish = async () => {
    await save();
    try {
      const w = await client.publish(workflow.id);
      onChange(w);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const run = async () => {
    await save();
    try {
      onExecution(await client.run(workflow.id, null));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const removeSelected = () => {
    if (!selected || selected.type === "trigger") return;
    updateDefinition((d) => ({
      ...d,
      nodes: d.nodes.filter((n) => n.id !== selected.id),
      edges: d.edges.filter((e) => e.source !== selected.id && e.target !== selected.id),
    }));
    setSelectedId(null);
  };
  return (
    <div className="flex h-dvh flex-col bg-canvas text-ink">
      <header className="flex min-h-16 items-center gap-3 border-b border-line bg-surface px-4">
        <button className="rounded-lg p-2 hover:bg-stone" onClick={onBack}>
          <ArrowLeft className="size-4" />
        </button>
        <input className="w-56 bg-transparent text-lg font-semibold outline-none" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="rounded-lg border border-line bg-surface px-2 py-1 text-xs" value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <span className="rounded-full bg-stone px-2 py-1 text-xs text-ink-muted">
          Draft v{workflow.draftVersion}
          {workflow.publishedVersion ? ` · Published v${workflow.publishedVersion}` : ""}
        </span>
        <div className="ml-auto flex gap-2">
          <button className="rounded-lg border border-line px-3 py-2 text-sm" disabled={busy} onClick={save}>
            <Save className="mr-1 inline size-4" />
            Save
          </button>
          <button className="rounded-lg border border-line px-3 py-2 text-sm" onClick={publish}>
            <Send className="mr-1 inline size-4" />
            Publish
          </button>
          <button className="rounded-lg bg-accent px-4 py-2 text-sm text-white" onClick={run}>
            <Play className="mr-1 inline size-4" />
            Run
          </button>
        </div>
      </header>
      {error && <div className="bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div>}
      <div className="flex min-h-0 flex-1">
        <aside className="w-40 border-r border-line bg-surface p-3">
          <p className="mb-3 text-xs font-medium uppercase text-ink-muted">Add step</p>
          <div className="space-y-2">
            {[
              ["script", "Script", Braces],
              ["agent", "Agent", Bot],
              ["connector", "Connector", Unplug],
              ["subworkflow", "Subworkflow", GitBranch],
              ["output", "Output", WorkflowIcon],
            ].map(([type, label, Icon]: any) => (
              <button
                key={type}
                className="flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-left text-sm hover:bg-stone"
                onClick={() => addNode(type)}
              >
                <Icon className="size-4 text-ink-muted" />
                {label}
              </button>
            ))}
          </div>
          <p className="mt-5 text-xs leading-5 text-ink-muted">Drag between handles to connect steps. Select a step to configure its input and output.</p>
        </aside>
        <main className="min-w-0 flex-1" onClick={() => setSelectedId(null)}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(event, n) => {
              event.stopPropagation();
              setSelectedId(n.id);
            }}
            fitView
            proOptions={{ hideAttribution: false }}
          >
            <Background />
            <Controls />
            <MiniMap />
          </ReactFlow>
        </main>
        {selected && (
          <aside className="w-80 border-l border-line bg-surface" onClick={(e) => e.stopPropagation()}>
            <NodeConfig
              node={selected}
              definition={definition}
              workflows={workflows}
              metadata={currentMetadata}
              onChange={(n) => updateDefinition((d) => ({ ...d, nodes: d.nodes.map((x) => (x.id === n.id ? n : x)) }))}
            />
            {selected.type !== "trigger" && (
              <button className="m-4 text-sm text-destructive" onClick={removeSelected}>
                Delete step
              </button>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

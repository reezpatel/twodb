import { useCallback, useEffect, useMemo, useState } from "react";
import { addEdge, Background, Controls, MiniMap, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Button, STEP_DRAG_TYPE, WorkflowCanvasLayout, WorkflowEditorToolbar, WorkflowErrorBar, WorkflowNodeCard, WorkflowSidePanel, WorkflowStepPalette } from "@twodb/blocks";
import type { Execution, Space, Workflow, WorkflowDefinition, WorkflowNode } from "../lib/kinetic-client";
import type { EditorMetadata } from "../lib/kinetic-client";
import { NodeConfig } from "./NodeConfig";
import { WorkflowTabs } from "./WorkflowTabs";
import { AgentDialog } from "./AgentDialog";
import { paths } from "../lib/routes";

/** Square node edge (px) — keep in sync with `size-28` in WorkflowNodeCard; used to centre a dropped node on the cursor. */
const NODE_SIZE = 112;
const DEFAULT_VIEWPORT = { minZoom: 0.25, maxZoom: 1.5, fitMaxZoom: 0.8 };

const nodeTypes = { workflow: WorkflowNodeCard };

export function WorkflowEditor({
  workflow,
  spaces,
  workflows,
  metadata,
  onBack,
  onChange,
  onExecution,
  navigate,
  client,
}: {
  workflow: Workflow;
  spaces: Space[];
  workflows: Workflow[];
  metadata: EditorMetadata | null;
  onBack: () => void;
  onChange: (w: Workflow) => void;
  onExecution: (e: Execution) => void;
  navigate: (path: string) => void;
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
      .then((m) => {
        setMetadataState(m);
        if (m.errors?.length) setError("Couldn't load connectors/agents: " + m.errors.join("; "));
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  const [agentDialogId, setAgentDialogId] = useState<string | null>(null);
  const [metadataState, setMetadataState] = useState<EditorMetadata | null>(metadata);
  const currentMetadata = metadataState ?? metadata;
  /** Re-read agents/connectors (after an agent was created or renamed) without losing the rest of the metadata. */
  const refreshMetadata = useCallback(
    () =>
      client
        .metadata()
        .then(setMetadataState)
        .catch((e) => setError(e.message)),
    [client],
  );
  const selected = definition.nodes.find((n) => n.id === selectedId);
  const updateDefinition = (fn: (d: WorkflowDefinition) => WorkflowDefinition) => setDefinition((d) => fn(d));
  const onConnect = useCallback(
    (c: Connection) => {
      setEdges((eds) => addEdge(c, eds));
      updateDefinition((d) => ({ ...d, edges: [...d.edges, { id: crypto.randomUUID(), source: c.source, target: c.target }] }));
    },
    [setEdges],
  );
  const [flow, setFlow] = useState<ReactFlowInstance | null>(null);
  const addNode = (type: WorkflowNode["type"], at?: { x: number; y: number }) => {
    const id = crypto.randomUUID(),
      key = `${type}_${definition.nodes.length}`;
    const defaults: any = {
      script: { code: "function main(input) {\n  return { input, processed: true };\n}" },
      agent: { agentId: "", prompt: "Process the supplied input and return JSON." },
      connector: { instanceId: "", command: "", params: {} },
      subworkflow: { workflowId: "", input: {} },
      output: {},
    };
    const n: WorkflowNode = { id, key, name: `New ${type}`, type, position: at ?? { x: 360, y: 100 + definition.nodes.length * 80 }, config: defaults[type] ?? {} };
    updateDefinition((d) => ({ ...d, nodes: [...d.nodes, n] }));
    setSelectedId(id);
  };
  const onDrop = (event: React.DragEvent) => {
    const type = event.dataTransfer.getData(STEP_DRAG_TYPE) as WorkflowNode["type"];
    if (!type || !flow) return;
    event.preventDefault();
    const p = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    addNode(type, { x: Math.round(p.x - NODE_SIZE / 2), y: Math.round(p.y - NODE_SIZE / 2) });
  };
  const onDragOver = (event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes(STEP_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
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
    <WorkflowCanvasLayout
      toolbar={
        <WorkflowEditorToolbar
          name={name}
          onNameChange={setName}
          spaces={spaces}
          spaceId={spaceId}
          onSpaceChange={setSpaceId}
          draftVersion={workflow.draftVersion}
          publishedVersion={workflow.publishedVersion}
          busy={busy}
          onBack={onBack}
          onSave={save}
          onPublish={publish}
          onRun={run}
        />
      }
      tabs={<WorkflowTabs workflowId={workflow.id} active="editor" navigate={navigate} />}
      banner={error ? <WorkflowErrorBar>{error}</WorkflowErrorBar> : null}
      left={<WorkflowStepPalette />}
      onCanvasClick={() => setSelectedId(null)}
      right={
        selected ? (
          <WorkflowSidePanel onClick={(e) => e.stopPropagation()}>
            <NodeConfig
              node={selected}
              definition={definition}
              workflows={workflows}
              metadata={currentMetadata}
              onChange={(n) => updateDefinition((d) => ({ ...d, nodes: d.nodes.map((x) => (x.id === n.id ? n : x)) }))}
              onConfigureAgent={setAgentDialogId}
              onCreateAgent={async () => {
                try {
                  // Created with a placeholder name; the dialog opens with the name editable inline.
                  const agent = await client.createAgent({ name: "New automation agent", spaceIds: [spaceId] });
                  await refreshMetadata();
                  updateDefinition((d) => ({ ...d, nodes: d.nodes.map((x) => (x.id === selected.id ? { ...x, config: { ...x.config, agentId: agent.id } } : x)) }));
                  setAgentDialogId(agent.id);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            />
            {selected.type !== "trigger" && (
              <Button variant="ghost" className="m-4" onClick={removeSelected}>
                Delete step
              </Button>
            )}
          </WorkflowSidePanel>
        ) : null
      }
    >
      {agentDialogId ? (
        <AgentDialog agentId={agentDialogId} client={client} spaces={spaces} onClose={() => setAgentDialogId(null)} onChanged={() => void refreshMetadata()} />
      ) : null}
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
        onInit={setFlow}
        onDrop={onDrop}
        onDragOver={onDragOver}
        minZoom={DEFAULT_VIEWPORT.minZoom}
        maxZoom={DEFAULT_VIEWPORT.maxZoom}
        fitView
        fitViewOptions={{ maxZoom: DEFAULT_VIEWPORT.fitMaxZoom, padding: 0.4 }}
        proOptions={{ hideAttribution: false }}
      >
        <Background />
        <Controls />
        <MiniMap />
      </ReactFlow>
    </WorkflowCanvasLayout>
  );
}

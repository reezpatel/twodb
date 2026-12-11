import { useCallback, useEffect, useMemo, useState } from "react";
import { addEdge, Background, Controls, MiniMap, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Button, WorkflowCanvasLayout, WorkflowEditorToolbar, WorkflowErrorBar, WorkflowNodeCard, WorkflowSidePanel, WorkflowStepPalette } from "@twodb/blocks";
import type { Execution, Space, Workflow, WorkflowDefinition, WorkflowNode } from "../lib/kinetic-client";
import type { EditorMetadata } from "../lib/kinetic-client";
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
      banner={error ? <WorkflowErrorBar>{error}</WorkflowErrorBar> : null}
      left={<WorkflowStepPalette onAdd={addNode} />}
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
    </WorkflowCanvasLayout>
  );
}

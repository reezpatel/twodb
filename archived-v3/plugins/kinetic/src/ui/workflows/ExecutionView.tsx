import type * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Background, Controls, ReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ExecutionSummary, ExecutionToolbar, NodeRunDetail, WorkflowCanvasLayout, WorkflowNodeCard, WorkflowSidePanel, Button } from "@twodb/blocks";
import type { Execution, NodeExecution } from "../lib/kinetic-client";

const nodeTypes = { workflow: WorkflowNodeCard };

export function ExecutionView({
  initial,
  onBack,
  onOpenExecution,
  client,
  tabs,
}: {
  initial: Execution;
  onBack: () => void;
  onOpenExecution: (e: Execution) => void;
  client: import("../lib/kinetic-client").KineticClient;
  /** Editor | Executions switcher (the execution is shown under the Executions tab). */
  tabs?: React.ReactNode;
}) {
  const [execution, setExecution] = useState(initial),
    [selectedId, setSelectedId] = useState<string | null>(null),
    [tab, setTab] = useState<"input" | "output" | "logs" | "details">("output");
  useEffect(() => {
    setExecution(initial);
  }, [initial]);
  useEffect(() => {
    const active = ["queued", "running", "waiting"].includes(initial.status);
    if (!active) return;
    // Poll while the execution is live (the plugin streams SSE for API-key callers; the console
    // plugin view polls the executions.get RPC — 1s is live enough and keeps the view simple).
    const timer = setInterval(() => {
      void client
        .execution(initial.id)
        .then(setExecution)
        .catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [initial.id, initial.status, client]);
  const nodes: Node[] = useMemo(
    () =>
      (execution.definition?.nodes ?? []).map((n) => {
        const run = execution.nodes?.find((x) => x.nodeId === n.id);
        return { id: n.id, type: "workflow", position: n.position, data: { ...n, status: run?.status, attempts: run?.attempts } };
      }),
    [execution],
  );
  const edges: Edge[] = execution.definition?.edges ?? [];
  const selected = execution.nodes?.find((n) => n.nodeId === selectedId);
  const active = ["queued", "running", "waiting"].includes(execution.status);
  return (
    <WorkflowCanvasLayout
      tabs={tabs}
      toolbar={
        <ExecutionToolbar
          shortId={execution.id.slice(-8)}
          version={execution.version}
          createdAt={execution.createdAt}
          status={execution.status}
          active={active}
          onBack={onBack}
          onCancel={() => void client.cancel(execution.id)}
          onRetry={() => void client.retry(execution.id).then(onOpenExecution)}
        />
      }
      right={
        <WorkflowSidePanel width="lg" className="flex flex-col">
          {selected ? (
            <NodeRunDetail
              name={selected.name}
              type={selected.type}
              attempts={selected.attempts}
              status={selected.status}
              tab={tab}
              onTabChange={setTab}
              error={selected.error}
              value={tab === "details" ? selected.external : selected[tab]}
              footer={
                <>
                  {selected.external?.sessionId && (
                    <Button asChild variant="ghost" className="mt-4">
                      <a href={`/decode/#/sessions/${selected.external.sessionId}`}>Open decode session</a>
                    </Button>
                  )}
                  {selected.external?.executionId && (
                    <Button variant="ghost" className="mt-4" onClick={() => void client.execution(selected.external.executionId).then(onOpenExecution)}>
                      Open child execution
                    </Button>
                  )}
                </>
              }
            />
          ) : (
            <ExecutionSummary
              trigger={execution.trigger}
              variables={Object.fromEntries((execution.nodes ?? []).filter((n) => n.status === "succeeded" && n.type !== "trigger").map((n) => [n.nodeKey, n.output]))}
              output={execution.output}
              footer={
                execution.parentExecutionId ? (
                  <Button variant="ghost" className="mt-4" onClick={() => void client.execution(execution.parentExecutionId!).then(onOpenExecution)}>
                    Open parent execution
                  </Button>
                ) : null
              }
            />
          )}
        </WorkflowSidePanel>
      }
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        onNodeClick={(_, n) => {
          setSelectedId(n.id);
          setTab("output");
        }}
        minZoom={0.25}
        maxZoom={1.5}
        fitView
        fitViewOptions={{ maxZoom: 0.8, padding: 0.4 }}
      >
        <Background />
        <Controls />
      </ReactFlow>
    </WorkflowCanvasLayout>
  );
}

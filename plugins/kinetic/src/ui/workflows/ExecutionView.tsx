import { useEffect, useMemo, useState } from "react";
import { Background, Controls, ReactFlow, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowLeft, Ban, CheckCircle2, CircleDashed, RotateCcw, XCircle } from "lucide-react";
import type { Execution, NodeExecution } from "../lib/kinetic-client";
import { WorkflowNodeCard } from "./WorkflowNodeCard";

const nodeTypes = { workflow: WorkflowNodeCard };

export function ExecutionView({
  initial,
  onBack,
  onOpenExecution,
  client,
}: {
  initial: Execution;
  onBack: () => void;
  onOpenExecution: (e: Execution) => void;
  client: import("../lib/kinetic-client").KineticClient;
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
    <div className="flex h-dvh flex-col bg-canvas text-ink">
      <header className="flex min-h-16 items-center gap-3 border-b border-line bg-surface px-4">
        <button className="rounded-lg p-2 hover:bg-stone" onClick={onBack}>
          <ArrowLeft className="size-4" />
        </button>
        <div>
          <h1 className="font-semibold">Execution {execution.id.slice(-8)}</h1>
          <p className="text-xs text-ink-muted">
            Workflow v{execution.version} · {new Date(execution.createdAt).toLocaleString()}
          </p>
        </div>
        <Status status={execution.status} />
        <div className="ml-auto flex gap-2">
          {active && (
            <button className="rounded-lg border border-line px-3 py-2 text-sm" onClick={() => void client.cancel(execution.id)}>
              <Ban className="mr-1 inline size-4" />
              Cancel
            </button>
          )}
          <button className="rounded-lg border border-line px-3 py-2 text-sm" onClick={() => void client.retry(execution.id).then(onOpenExecution)}>
            <RotateCcw className="mr-1 inline size-4" />
            Retry
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1">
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
            fitView
          >
            <Background />
            <Controls />
          </ReactFlow>
        </main>
        <aside className="flex w-[30rem] flex-col border-l border-line bg-surface">
          {selected ? (
            <>
              <div className="border-b border-line p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-medium">{selected.name}</h2>
                    <p className="text-xs capitalize text-ink-muted">
                      {selected.type} · {selected.attempts} attempts
                    </p>
                  </div>
                  <Status status={selected.status} />
                </div>
                <div className="mt-3 flex gap-1">
                  {(["input", "output", "logs", "details"] as const).map((t) => (
                    <button
                      key={t}
                      className={`rounded-md px-3 py-1.5 text-xs capitalize ${tab === t ? "bg-stone text-ink" : "text-ink-muted"}`}
                      onClick={() => setTab(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-auto p-4">
                {selected.error && (
                  <pre className="mb-3 whitespace-pre-wrap rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                    {JSON.stringify(selected.error, null, 2)}
                  </pre>
                )}
                <Json value={tab === "details" ? selected.external : selected[tab]} />
                {selected.external?.sessionId && (
                  <a className="mt-4 block text-sm text-accent underline" href={`/decode/#/sessions/${selected.external.sessionId}`}>
                    Open decode session
                  </a>
                )}
                {selected.external?.executionId && (
                  <button
                    className="mt-4 text-sm text-accent underline"
                    onClick={() => void client.execution(selected.external.executionId).then(onOpenExecution)}
                  >
                    Open child execution
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="p-5">
              <h2 className="font-medium">Execution details</h2>
              <p className="mt-1 text-sm text-ink-muted">Select a node to inspect its exact input, output, logs and external run.</p>
              <h3 className="mb-2 mt-6 text-xs font-medium uppercase text-ink-muted">Trigger</h3>
              <Json value={execution.trigger} />
              <h3 className="mb-2 mt-6 text-xs font-medium uppercase text-ink-muted">Variables by node key</h3>
              <Json
                value={Object.fromEntries(
                  (execution.nodes ?? []).filter((n) => n.status === "succeeded" && n.type !== "trigger").map((n) => [n.nodeKey, n.output]),
                )}
              />
              <h3 className="mb-2 mt-6 text-xs font-medium uppercase text-ink-muted">Final output</h3>
              <Json value={execution.output} />
              {execution.parentExecutionId && (
                <button
                  className="mt-4 text-sm text-accent underline"
                  onClick={() => void client.execution(execution.parentExecutionId!).then(onOpenExecution)}
                >
                  Open parent execution
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
function Status({ status }: { status: string }) {
  const Icon = status === "succeeded" ? CheckCircle2 : status === "failed" || status === "cancelled" ? XCircle : CircleDashed;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs ${status === "succeeded" ? "bg-emerald-500/10 text-emerald-700" : status === "failed" ? "bg-destructive/10 text-destructive" : "bg-stone text-ink-muted"}`}
    >
      <Icon className="size-3.5" />
      {status}
    </span>
  );
}
function Json({ value }: { value: any }) {
  return <pre className="whitespace-pre-wrap break-words rounded-lg bg-stone/60 p-3 font-mono text-xs text-ink">{JSON.stringify(value ?? null, null, 2)}</pre>;
}

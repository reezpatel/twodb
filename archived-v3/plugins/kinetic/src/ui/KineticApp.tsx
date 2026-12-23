import { useEffect, useState } from "react";
import { useKinetic } from "./lib/kinetic-context";
import { paths } from "./lib/routes";
import type { Execution } from "./lib/kinetic-client";
import { WorkflowList } from "./workflows/WorkflowList";
import { WorkflowEditor } from "./workflows/WorkflowEditor";
import { ExecutionView } from "./workflows/ExecutionView";
import { ExecutionsTab } from "./workflows/ExecutionsTab";
import { WorkflowTabs } from "./workflows/WorkflowTabs";

/** Kinetic scene, driven by the URL: workflow list → editor | executions → one execution. */
export function KineticApp() {
  const app = useKinetic();
  const { route, selected, navigate } = app;

  if (route.name === "workflow") {
    if (!selected) return <p className="p-6 text-sm text-ink-muted">{app.loading ? "Loading workflow…" : "Workflow not found."}</p>;
    if (route.tab === "executions" && route.executionId)
      return <ExecutionRoute key={route.executionId} workflowId={selected.id} executionId={route.executionId} />;
    if (route.tab === "executions") return <ExecutionsTab workflow={selected} spaces={app.spaces} client={app.client} navigate={navigate} />;
    return (
      <WorkflowEditor
        key={selected.id}
        workflow={selected}
        spaces={app.spaces}
        workflows={app.workflows}
        metadata={null}
        client={app.client}
        navigate={navigate}
        onBack={() => {
          navigate(paths.home());
          void app.refresh();
        }}
        onChange={app.changeWorkflow}
        onExecution={app.openExecution}
      />
    );
  }
  return (
    <WorkflowList
      workflows={app.workflows}
      loading={app.loading}
      error={app.error}
      onCreate={() => void app.create()}
      onOpen={app.select}
      onExecutions={app.openExecutions}
      onDelete={(w) => void app.remove(w)}
    />
  );
}

/** Loads the execution named in the URL, then hands it to the live view. */
function ExecutionRoute({ workflowId, executionId }: { workflowId: string; executionId: string }) {
  const { client, navigate, openExecution } = useKinetic();
  const [execution, setExecution] = useState<Execution | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    client
      .execution(executionId)
      .then(setExecution)
      .catch((e) => setError((e as Error).message));
  }, [client, executionId]);
  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>;
  if (!execution) return <p className="p-6 text-sm text-ink-muted">Loading execution…</p>;
  return (
    <ExecutionView
      initial={execution}
      client={client}
      tabs={<WorkflowTabs workflowId={workflowId} active="executions" navigate={navigate} />}
      onBack={() => navigate(paths.executions(workflowId))}
      onOpenExecution={openExecution}
    />
  );
}

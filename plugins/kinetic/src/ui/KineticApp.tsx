import { useKinetic } from "./lib/kinetic-context";

/** Kinetic scene: workflow list → editor → execution view (ported from the twoloop webapp App.tsx). */
export function KineticApp() {
  const app = useKinetic();
  if (app.execution)
    return (
      <ExecutionView
        initial={app.execution}
        client={app.client}
        onBack={() => {
          app.setExecution(null);
          void app.refresh();
        }}
        onOpenExecution={app.setExecution}
      />
    );
  if (app.selected)
    return (
      <WorkflowEditor
        workflow={app.selected}
        spaces={app.spaces}
        workflows={app.workflows}
        metadata={null}
        client={app.client}
        onBack={() => {
          app.select(null);
          void app.refresh();
        }}
        onChange={app.changeWorkflow}
        onExecution={app.setExecution}
      />
    );
  return (
    <WorkflowList
      workflows={app.workflows}
      loading={app.loading}
      error={app.error}
      onCreate={() => void app.create()}
      onOpen={app.select}
      onExecutions={(w) => void app.openExecutions(w)}
      onDelete={(w) => void app.remove(w)}
    />
  );
}

import { WorkflowList } from "./workflows/WorkflowList";
import { WorkflowEditor } from "./workflows/WorkflowEditor";
import { ExecutionView } from "./workflows/ExecutionView";

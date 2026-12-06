import { useCallback, useEffect, useState } from "react";
import { api, blankDefinition, type Execution, type Space, type Workflow } from "./lib/api.js";
import { WorkflowList } from "./workflows/WorkflowList.js";
import { WorkflowEditor } from "./workflows/WorkflowEditor.js";
import { ExecutionView } from "./workflows/ExecutionView.js";

export function App() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]),
    [spaces, setSpaces] = useState<Space[]>([]);
  const [selected, setSelected] = useState<Workflow | null>(null),
    [execution, setExecution] = useState<Execution | null>(null);
  const [error, setError] = useState<string | null>(null),
    [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      const [w, s] = await Promise.all([api.workflows(), api.spaces()]);
      setWorkflows(w);
      setSpaces(s.spaces);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const create = async () => {
    if (!spaces[0]) return setError("No space available");
    try {
      const w = await api.create({ name: "Untitled workflow", spaceId: spaces[0].id, definition: blankDefinition() });
      setWorkflows((v) => [w, ...v]);
      setSelected(w);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (execution)
    return (
      <ExecutionView
        initial={execution}
        onBack={() => {
          setExecution(null);
          void refresh();
        }}
        onOpenExecution={setExecution}
      />
    );
  if (selected)
    return (
      <WorkflowEditor
        workflow={selected}
        spaces={spaces}
        workflows={workflows}
        onBack={() => {
          setSelected(null);
          void refresh();
        }}
        onChange={(w) => {
          setSelected(w);
          setWorkflows((v) => v.map((x) => (x.id === w.id ? w : x)));
        }}
        onExecution={setExecution}
      />
    );
  return (
    <WorkflowList
      workflows={workflows}
      loading={loading}
      error={error}
      onCreate={create}
      onOpen={setSelected}
      onExecutions={async (w) => {
        const runs = await api.executions(w.id);
        if (runs[0]) setExecution(runs[0]);
        else setError("No executions yet");
      }}
      onDelete={async (w) => {
        if (confirm(`Delete ${w.name}?`)) {
          await api.remove(w.id);
          await refresh();
        }
      }}
    />
  );
}

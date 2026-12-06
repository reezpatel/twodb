import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createKineticClient, listSpaces, type Execution, type KineticClient, type Space, type Workflow, type WorkflowDefinition } from "./kinetic-client";

/**
 * App-level Kinetic state — the holding hook per blocks/CONVENTIONS.md (ported from the twoloop webapp App.tsx).
 * Owns: workflow list, spaces, editor selection, execution view, errors and the create/refresh cycle.
 */

interface KineticState {
  client: KineticClient;
  loading: boolean;
  error: string | null;
  workflows: Workflow[];
  spaces: Space[];
  selected: Workflow | null;
  execution: Execution | null;
  refresh: () => Promise<void>;
  create: () => Promise<void>;
  select: (w: Workflow | null) => void;
  changeWorkflow: (w: Workflow) => void;
  setExecution: (e: Execution | null) => void;
  openExecutions: (w: Workflow) => Promise<void>;
  remove: (w: Workflow) => Promise<void>;
}

const KineticContext = createContext<KineticState | null>(null);

export function KineticProvider({ host, children }: { host: ConsolePluginContext; children: ReactNode }) {
  const client = useMemo(() => createKineticClient(host), [host]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]),
    [spaces, setSpaces] = useState<Space[]>([]);
  const [selected, setSelected] = useState<Workflow | null>(null),
    [execution, setExecution] = useState<Execution | null>(null);
  const [error, setError] = useState<string | null>(null),
    [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const [w, s] = await Promise.all([client.workflows(), listSpaces(host.workspaceId)]);
      setWorkflows(w);
      setSpaces(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [client, host.workspaceId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = useCallback(async () => {
    if (!spaces[0]) return setError("No space available");
    try {
      const w = await client.create({ name: "Untitled workflow", spaceId: spaces[0].id, definition: blankDefinitionSafe() });
      setWorkflows((v) => [w, ...v]);
      setSelected(w);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [client, spaces]);

  const changeWorkflow = useCallback((w: Workflow) => {
    setSelected(w);
    setWorkflows((v) => v.map((x) => (x.id === w.id ? w : x)));
  }, []);

  const openExecutions = useCallback(
    async (w: Workflow) => {
      try {
        const runs = await client.executions(w.id);
        if (runs[0]) setExecution(runs[0]);
        else setError("No executions yet");
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [client],
  );

  const remove = useCallback(
    async (w: Workflow) => {
      if (!confirm(`Delete ${w.name}?`)) return;
      try {
        await client.remove(w.id);
        await refresh();
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [client, refresh],
  );

  const value: KineticState = {
    client,
    loading,
    error,
    workflows,
    spaces,
    selected,
    execution,
    refresh,
    create,
    select: setSelected,
    changeWorkflow,
    setExecution,
    openExecutions,
    remove,
  };
  return <KineticContext.Provider value={value}>{children}</KineticContext.Provider>;
}

export function useKinetic(): KineticState {
  const value = useContext(KineticContext);
  if (!value) throw new Error("useKinetic must be used inside KineticProvider");
  return value;
}

function blankDefinitionSafe(): WorkflowDefinition {
  return {
    nodes: [{ id: crypto.randomUUID(), key: "trigger", name: "Manual trigger", type: "trigger", position: { x: 80, y: 180 }, config: { kind: "manual" } }],
    edges: [],
  };
}

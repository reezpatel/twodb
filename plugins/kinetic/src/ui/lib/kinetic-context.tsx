import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { hostHref, matchRoute, paths, relativePath, type Route } from "./routes";
import { createKineticClient, listSpaces, type Execution, type Folder, type KineticClient, type Space, type Workflow, type WorkflowDefinition } from "./kinetic-client";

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
  folders: Folder[];
  /** The Space whose tab is open in the sidebar. */
  activeSpaceId: string | null;
  setActiveSpaceId: (id: string) => void;
  /** Current route, parsed from the host URL. */
  route: Route;
  navigate: (path: string, opts?: { replace?: boolean }) => void;
  /** The workflow in the URL, once the list has loaded (null while loading or if it doesn't exist). */
  selected: Workflow | null;
  refresh: () => Promise<void>;
  create: (folderId?: string | null) => Promise<void>;
  /** Creates a folder named "New folder" and returns it so the sidebar can start renaming. */
  createFolder: (parentId?: string | null) => Promise<Folder | null>;
  renameFolder: (folder: Folder, name: string) => Promise<void>;
  removeFolder: (folder: Folder) => Promise<void>;
  /** Move a workflow into a folder (null = Space root). */
  moveWorkflow: (workflow: Workflow, folderId: string | null) => Promise<void>;
  renameWorkflow: (workflow: Workflow, name: string) => Promise<void>;
  select: (w: Workflow | null) => void;
  changeWorkflow: (w: Workflow) => void;
  /** Open an execution in the URL (null → back to the workflow's history). */
  openExecution: (e: Execution) => void;
  openExecutions: (w: Workflow) => void;
  remove: (w: Workflow) => Promise<void>;
}

const KineticContext = createContext<KineticState | null>(null);

export function KineticProvider({ host, children }: { host: ConsolePluginContext; children: ReactNode }) {
  // The host hands over a new context object on every route change; only `call` matters for the client, so keep it stable.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const client = useMemo(() => createKineticClient(host), [host.call]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]),
    [spaces, setSpaces] = useState<Space[]>([]),
    [folders, setFolders] = useState<Folder[]>([]),
    [activeSpace, setActiveSpaceId] = useState<string | null>(null);
  const routePath = relativePath(host.basePath, host.routePath);
  const route = useMemo(() => matchRoute(routePath), [routePath]);
  const navigate = useCallback((path: string) => host.navigate(hostHref(host.basePath, path)), [host]);
  const [error, setError] = useState<string | null>(null),
    [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const [w, s, f] = await Promise.all([client.workflows(), listSpaces(host.workspaceId), client.folders()]);
      setWorkflows(w);
      setSpaces(s);
      setFolders(f);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [client, host.workspaceId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const activeSpaceId = activeSpace && spaces.some((x) => x.id === activeSpace) ? activeSpace : (spaces[0]?.id ?? null);

  const guard = useCallback(async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const create = useCallback(
    async (folderId?: string | null) => {
      if (!activeSpaceId) return setError("No space available");
      await guard(async () => {
        const w = await client.create({ name: "Untitled workflow", spaceId: activeSpaceId, folderId: folderId ?? null, definition: blankDefinitionSafe() });
        setWorkflows((v) => [w, ...v]);
        navigate(paths.editor(w.id));
      });
    },
    [client, activeSpaceId, guard, navigate],
  );

  const createFolder = useCallback(
    async (parentId?: string | null) => {
      if (!activeSpaceId) {
        setError("No space available");
        return null;
      }
      let created: Folder | null = null;
      await guard(async () => {
        created = await client.createFolder({ name: "New folder", spaceId: activeSpaceId, parentId: parentId ?? null });
        setFolders((v) => [...v, created!]);
      });
      return created;
    },
    [client, activeSpaceId, guard],
  );

  const renameFolder = useCallback(
    (folder: Folder, name: string) =>
      guard(async () => {
        const f = await client.updateFolder(folder.id, { name });
        setFolders((v) => v.map((x) => (x.id === f.id ? f : x)));
      }),
    [client, guard],
  );

  const removeFolder = useCallback(
    async (folder: Folder) => {
      if (!confirm(`Delete folder "${folder.name}"? Workflows inside move to the top level.`)) return;
      await guard(async () => {
        await client.removeFolder(folder.id);
        await refresh();
      });
    },
    [client, guard, refresh],
  );

  const moveWorkflow = useCallback(
    (workflow: Workflow, folderId: string | null) =>
      guard(async () => {
        const w = await client.update(workflow.id, { folderId });
        setWorkflows((v) => v.map((x) => (x.id === w.id ? w : x)));
      }),
    [client, guard],
  );

  const renameWorkflow = useCallback(
    (workflow: Workflow, name: string) =>
      guard(async () => {
        const w = await client.update(workflow.id, { name });
        setWorkflows((v) => v.map((x) => (x.id === w.id ? w : x)));
      }),
    [client, guard],
  );

  const changeWorkflow = useCallback((w: Workflow) => {
    setWorkflows((v) => v.map((x) => (x.id === w.id ? w : x)));
  }, []);

  const openExecution = useCallback((e: Execution) => navigate(paths.execution(e.workflowId, e.id)), [navigate]);
  const openExecutions = useCallback((w: Workflow) => navigate(paths.executions(w.id)), [navigate]);

  const selected = route.name === "workflow" ? (workflows.find((w) => w.id === route.workflowId) ?? null) : null;

  const remove = useCallback(
    async (w: Workflow) => {
      if (!confirm(`Delete ${w.name}?`)) return;
      try {
        await client.remove(w.id);
        if (route.name === "workflow" && route.workflowId === w.id) navigate(paths.home());
        await refresh();
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [client, refresh, route, navigate],
  );

  const value: KineticState = {
    client,
    loading,
    error,
    workflows,
    spaces,
    folders,
    activeSpaceId,
    setActiveSpaceId,
    route,
    navigate,
    selected,
    refresh,
    create,
    createFolder,
    renameFolder,
    removeFolder,
    moveWorkflow,
    renameWorkflow,
    select: (w) => navigate(w ? paths.editor(w.id) : paths.home()),
    changeWorkflow,
    openExecution,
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

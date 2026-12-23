import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createDriveClient, type DriveClient, type EntryDto, type BackendDto, type VirtualStorageDto } from "../lib/drive-client";

// ---------------------------------------------------------------------------
// Holding hook for the whole drive: sidebar tree (backends → virtual
// storages), the active virtual storage + path, and the entry list of the
// open folder. Mirrors the legacy useDrive but every call goes through the
// console host (`context.call`).
// ---------------------------------------------------------------------------

export type View = "files" | "trash" | "settings";

export interface DriveState {
  client: DriveClient;
  view: View;
  backends: BackendDto[];
  storages: VirtualStorageDto[];
  treeLoading: boolean;
  treeError: string | null;

  activeStorageId: string | null;
  activeStorage: VirtualStorageDto | null;
  path: string;

  entries: EntryDto[];
  entriesLoading: boolean;
  entriesError: string | null;

  selectView(view: View): void;
  openStorage(id: string): void;
  openFolder(path: string): void;
  navigateTo(segmentCount: number): void;
  refreshTree(): void;
  refreshEntries(): void;
}

const DriveContext = createContext<DriveState | null>(null);

export function DriveProvider({ client, children }: { client: DriveClient; children: ReactNode }) {
  const [view, setView] = useState<View>("files");
  const [backends, setBackends] = useState<BackendDto[]>([]);
  const [storages, setStorages] = useState<VirtualStorageDto[]>([]);
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [activeStorageId, setActiveStorageId] = useState<string | null>(null);
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<EntryDto[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [entriesError, setEntriesError] = useState<string | null>(null);

  const refreshTree = useCallback(async () => {
    setTreeLoading(true);
    try {
      const res = await client.listTree();
      setBackends(res.backends);
      setStorages(res.storages);
      setTreeError(null);
      // Keep the active storage valid.
      setActiveStorageId((cur) => (cur && res.storages.some((s) => s.id === cur) ? cur : (res.storages[0]?.id ?? null)));
    } catch (e) {
      setTreeError(e instanceof Error ? e.message : String(e));
    } finally {
      setTreeLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void refreshTree();
  }, [refreshTree]);

  const activeStorage = useMemo(() => storages.find((s) => s.id === activeStorageId) ?? null, [storages, activeStorageId]);

  const refreshEntries = useCallback(async () => {
    if (!activeStorageId) {
      setEntries([]);
      return;
    }
    setEntriesLoading(true);
    try {
      const res = await client.listEntries(activeStorageId, path, view === "trash");
      setEntries(res.entries);
      setEntriesError(null);
    } catch (e) {
      setEntriesError(e instanceof Error ? e.message : String(e));
    } finally {
      setEntriesLoading(false);
    }
  }, [client, activeStorageId, path, view]);

  useEffect(() => {
    void refreshEntries();
  }, [refreshEntries]);

  const selectView = useCallback((next: View) => {
    setView(next);
    setPath("");
  }, []);

  const openStorage = useCallback((id: string) => {
    setActiveStorageId(id);
    setPath("");
    setView("files");
  }, []);

  const openFolder = useCallback((folderPath: string) => {
    setPath(folderPath);
    setView("files");
  }, []);

  const navigateTo = useCallback((segmentCount: number) => {
    setPath((cur) => cur.split("/").slice(0, segmentCount).join("/"));
  }, []);

  const value: DriveState = {
    client,
    view,
    backends,
    storages,
    treeLoading,
    treeError,
    activeStorageId,
    activeStorage,
    path,
    entries,
    entriesLoading,
    entriesError,
    selectView,
    openStorage,
    openFolder,
    navigateTo,
    refreshTree,
    refreshEntries,
  };

  return <DriveContext.Provider value={value}>{children}</DriveContext.Provider>;
}

export function useDrive(): DriveState {
  const ctx = useContext(DriveContext);
  if (!ctx) throw new Error("useDrive must be used inside DriveProvider");
  return ctx;
}

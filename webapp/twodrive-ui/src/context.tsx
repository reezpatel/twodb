import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { messageOf, useToasts, type Me } from "@twodb/app-kit";
import type { DriveInfo, NodeInfo, StartInfo } from "./api/twodrive.ts";
import type { DriveId, NodeId } from "./domain.ts";
import type { Host } from "./host.ts";
import { createUploadController, type UploadController } from "./transfers/uploads.ts";

// Kernel member ids are supplied by app-kit's shared `kernel.members` method.

export interface DriveActions {
  refresh(): Promise<void>;
  upload(files: File[]): Promise<void>;
  uploadFolder(files: File[]): Promise<void>;
  setDestination(destination: { driveId: DriveId; parentId: NodeId | null }): void;
  setDialog(dialog: DialogState | null): void;
}
export type DialogState =
  | { kind: "new-folder" }
  | { kind: "new-drive" }
  | { kind: "rename-drive"; drive: DriveInfo }
  | { kind: "delete-drive"; drive: DriveInfo }
  | { kind: "recover-drive"; drive: DriveInfo }
  | { kind: "rename"; node: NodeInfo }
  | { kind: "share"; node: NodeInfo }
  | { kind: "preview"; node: NodeInfo }
  | { kind: "delete"; nodes: NodeInfo[]; permanent: boolean; mounted: boolean }
  | { kind: "restore"; nodes: NodeInfo[] }
  | { kind: "transfer"; nodes: NodeInfo[]; mode: "move" | "copy" }
  | { kind: "archive"; nodes: NodeInfo[] }
  | { kind: "replace"; node: NodeInfo }
  | { kind: "empty-trash"; drive: DriveInfo };

interface Context {
  host: Host;
  me: Me;
  start: StartInfo;
  drives: DriveInfo[];
  destination: { driveId: DriveId; parentId: NodeId | null };
  dialog: DialogState | null;
  uploads: UploadController;
  setDestination: DriveActions["setDestination"];
  setDialog: DriveActions["setDialog"];
  refresh: DriveActions["refresh"];
  canEdit(drive?: DriveInfo): boolean;
  drive(id: string | undefined): DriveInfo | undefined;
}

const DriveContext = createContext<Context | null>(null);
export const useDrive = () => {
  const context = useContext(DriveContext);
  if (!context) throw new Error("TwoDriveProvider is missing.");
  return context;
};

export function TwoDriveProvider({ host, me, children }: { host: Host; me: Me; children: ReactNode }) {
  const client = useQueryClient();
  const start = useQuery({ queryKey: ["start", "twodrive.start"], queryFn: () => host.call("twodrive.start", {}) });
  const members = useQuery({ queryKey: ["members", "kernel.members"], queryFn: () => host.call("kernel.members", {}) });
  const [destination, setDestination] = useState<{ driveId: DriveId; parentId: NodeId | null } | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const settled = useCallback(() => { void client.invalidateQueries({ predicate: (query) => ["nodes", "recent", "start", "usage", "trash"].includes(query.queryKey[0] as string) }); }, [client]);
  const uploads = useMemo(() => start.data ? createUploadController(host, start.data.upload_concurrency || 3, settled) : null, [host, start.data, settled]);

  useEffect(() => {
    const off = host.onChange((areas) => {
      void client.invalidateQueries({ predicate: (query) => (areas as string[]).includes(query.queryKey[0] as string) });
    });
    return off;
  }, [client, host]);

  useEffect(() => () => uploads?.dispose(), [uploads]);

  useEffect(() => {
    if (!start.data || destination) return;
    setDestination({ driveId: start.data.my_files.id, parentId: null });
  }, [start.data, destination]);

  const refresh = useCallback(async () => {
    await client.invalidateQueries({ predicate: (query) => !["account", "me", "spaces"].includes(query.queryKey[0] as string) });
  }, [client]);

  if (!start.data || !members.data) {
    return <Beginning start={start} members={members} />;
  }
  if (!uploads || !destination) return null;

  const drives = start.data.drives;
  const value: Context = {
    host, me, start: start.data, drives, destination, dialog, uploads,
    setDestination, setDialog, refresh,
    canEdit: (drive) => !!drive && !drive.read_only && drive.role !== "view" && drive.state !== "removed",
    drive: (id) => drives.find((drive) => drive.id === id),
  };
  return <DriveContext value={value}>{children}</DriveContext>;
}

function Beginning({ start, members }: { start: ReturnType<typeof useQuery<StartInfo>>; members: ReturnType<typeof useQuery<unknown>> }) {
  const failed = [start, members].find((query) => query.error && !query.data);
  return (
    <main className="td-boot">
      <div className="td-boot-mark" aria-hidden="true">D</div>
      {failed ? (
        <div role="alert" className="grid max-w-md gap-3 text-center">
          <h1 className="text-xl font-semibold text-ink">TwoDrive could not connect</h1>
          <p className="text-sm text-ink-muted">{messageOf(failed.error)}</p>
          <button className="td-native-button" onClick={() => { void start.refetch(); void members.refetch(); }}>Try again</button>
        </div>
      ) : <p role="status" className="text-sm text-ink-muted">Opening your drives…</p>}
    </main>
  );
}

export function useUploads() {
  const { uploads } = useDrive();
  return useSyncExternalStore((listen) => uploads.subscribe(listen), () => uploads.getSnapshot(), () => uploads.getSnapshot());
}

export function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" ? true : navigator.onLine);
  useEffect(() => {
    const yes = () => setOnline(true);
    const no = () => setOnline(false);
    window.addEventListener("online", yes);
    window.addEventListener("offline", no);
    return () => { window.removeEventListener("online", yes); window.removeEventListener("offline", no); };
  }, []);
  return online;
}

export function useActionError() {
  const { toast } = useToasts();
  return useCallback((error: unknown) => toast(messageOf(error), { tone: "error" }), [toast]);
}

export function useActiveTransferWarning() {
  const uploads = useUploads();
  useEffect(() => {
    if (!uploads.active) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploads.active]);
}

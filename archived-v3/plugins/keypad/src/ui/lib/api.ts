import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import type {
  DatabaseDetail,
  Field,
  FieldConfig,
  FilterGroup,
  QueryResult,
  RecordDetail,
  RecordRef,
  SearchHit,
  SortSpec,
  SpaceTree,
  TrashItem,
  TreeNode,
  UserFieldType,
  View,
  ViewConfig,
  ViewType,
} from "../../shared/model.js";

/** Error thrown by the host transport: `call` rejects with an Error whose message is the error code. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface RecordPatch {
  title?: string;
  icon?: string | null;
  cover?: string | null;
  content?: Record<string, unknown>;
  config?: { fullWidth?: boolean };
  isFavorite?: boolean;
  parentId?: string | null;
  position?: number;
}

export interface RowQueryInput {
  viewId?: string;
  filter?: FilterGroup | null;
  sorts?: SortSpec[];
  search?: string;
  limit?: number;
}

export interface UploadResult {
  id: string;
  url: string;
}

export interface SpaceInfo {
  id: string;
  name: string;
}

/** `GET /api/spaces` — the console's own endpoint (the plugin UI runs on the console origin). */
async function listSpaces(workspaceId: string): Promise<SpaceInfo[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new ApiError(response.status, "spaces_unavailable", "Unable to load Spaces");
  const body = (await response.json()) as { spaces?: Array<{ id: string; name: string }> };
  return (body.spaces ?? []).map((s) => ({ id: s.id, name: s.name }));
}

export interface ApiClient {
  /** Sidebar trees, one per Space (a Space is a top-level entity; pages never cross Spaces). */
  tree(input?: TreeInput): Promise<{ spaces: SpaceTree[] }>;
  /** Spaces of the workspace with their names, from the console (same origin; cookie session). */
  spaces(): Promise<SpaceInfo[]>;
  children(id: string): Promise<{ nodes: TreeNode[] }>;
  record(id: string): Promise<RecordDetail>;
  /** Root pages/databases need a `spaceId`; with a parent the parent's Space wins. */
  createPage(b: {
    parentId?: string | null;
    spaceId?: string | null;
    title?: string;
    values?: Record<string, unknown>;
    content?: Record<string, unknown>;
  }): Promise<RecordDetail>;
  createDatabase(b: { parentId?: string | null; spaceId?: string | null; title?: string; inline?: boolean }): Promise<DatabaseDetail>;
  patchRecord(id: string, b: RecordPatch): Promise<{ ok: true }>;
  setValues(id: string, values: Record<string, unknown>): Promise<RecordDetail>;
  trash(id: string): Promise<{ ok: true }>;
  restore(id: string): Promise<{ ok: true }>;
  deleteForever(id: string): Promise<{ ok: true }>;
  backlinks(id: string): Promise<{ backlinks: (RecordRef & { snippet: string })[] }>;
  database(id: string): Promise<DatabaseDetail>;
  query(id: string, q: RowQueryInput): Promise<QueryResult>;
  createField(
    dbId: string,
    b: { name: string; type: UserFieldType; config?: FieldConfig; position?: number; twoWay?: boolean; reverseName?: string },
  ): Promise<Field>;
  patchField(id: string, b: { name?: string; type?: UserFieldType; config?: FieldConfig; position?: number }): Promise<Field>;
  deleteField(id: string): Promise<{ ok: true }>;
  createView(dbId: string, b: { name: string; type: ViewType; config?: ViewConfig }): Promise<View>;
  patchView(id: string, b: { name?: string; type?: ViewType; config?: ViewConfig; position?: number }): Promise<View>;
  duplicateView(id: string): Promise<View>;
  deleteView(id: string): Promise<{ ok: true }>;
  /** One Space (`spaceId`) or every Space the actor may read; hits carry `spaceId`. */
  search(q: string, opts?: { databaseId?: string; kind?: "page" | "database"; limit?: number; spaceId?: string }): Promise<{ hits: SearchHit[] }>;
  /** Trash of the given Spaces (default: every Space in scope); items carry `spaceId`. */
  trashList(spaceIds?: readonly string[]): Promise<{ items: TrashItem[] }>;
  emptyTrash(spaceIds?: readonly string[]): Promise<{ ok: true }>;
  upload(file: File, recordId?: string): Promise<UploadResult>;
}

/** Payload shapes of the `keypad` RPCs (see plugin.json) — kept identical to the legacy REST request bodies. */
export interface TreeInput {
  /** Spaces to load (subset of what the actor may read); omitted → the server decides (data-backed Spaces). */
  spaceIds?: string[];
}

export const RPC_PAYLOAD = {
  children: (id: string) => ({ id }),
  record: (id: string) => ({ id }),
  patchRecord: (id: string, patch: RecordPatch) => ({ id, ...patch }),
  setValues: (id: string, values: Record<string, unknown>) => ({ id, values }),
  backlinks: (id: string) => ({ id }),
  database: (id: string) => ({ id }),
  query: (id: string, q: RowQueryInput) => ({ id, ...q }),
  createField: (
    databaseId: string,
    b: { name: string; type: UserFieldType; config?: FieldConfig; position?: number; twoWay?: boolean; reverseName?: string },
  ) => ({
    databaseId,
    ...b,
  }),
  patchField: (id: string, b: { name?: string; type?: UserFieldType; config?: FieldConfig; position?: number }) => ({ id, ...b }),
  deleteField: (id: string) => ({ id }),
  createView: (databaseId: string, b: { name: string; type: ViewType; config?: ViewConfig }) => ({ databaseId, ...b }),
  patchView: (id: string, b: { name?: string; type?: ViewType; config?: ViewConfig; position?: number }) => ({ id, ...b }),
  duplicateView: (id: string) => ({ id }),
  deleteView: (id: string) => ({ id }),
  search: (q: string, opts: { databaseId?: string; kind?: "page" | "database"; limit?: number; spaceId?: string } = {}) => ({
    q,
    ...(opts.databaseId ? { databaseId: opts.databaseId } : {}),
    ...(opts.kind ? { kind: opts.kind } : {}),
    ...(opts.limit ? { limit: opts.limit } : {}),
    ...(opts.spaceId ? { spaceId: opts.spaceId } : {}),
  }),
  assetsCreate: (file: Pick<File, "name" | "type" | "size">, recordId?: string) => ({
    name: file.name,
    contentType: file.type || "application/octet-stream",
    size: file.size,
    ...(recordId ? { recordId } : {}),
  }),
} as const;

const trashPayload = (spaceIds?: readonly string[]) => (spaceIds?.length ? { spaceIds: [...spaceIds] } : {});

/** Typed client over the plugin's own RPCs, executed by the console host (`context.call`). */
export function createApiClient(context: ConsolePluginContext): ApiClient {
  const call = async <T>(method: string, payload?: unknown): Promise<T> => {
    try {
      return await context.call<T>(method, payload);
    } catch (cause) {
      // the host rejects with an Error whose message is the plugin error code
      const code = cause instanceof Error ? cause.message : String(cause ?? "error");
      throw new ApiError(0, code, code);
    }
  };
  const byId = (method: string, id: string) => ({ id });

  return {
    tree: (input: TreeInput = {}) => call("tree.get", input.spaceIds?.length ? { spaceIds: input.spaceIds } : {}),
    spaces: () => listSpaces(context.workspaceId),
    children: (id) => call("records.children", RPC_PAYLOAD.children(id)),
    record: (id) => call("records.get", RPC_PAYLOAD.record(id)),
    createPage: (b) => call("records.createPage", b),
    createDatabase: (b) => call("records.createDatabase", b),
    patchRecord: (id, b) => call("records.patch", RPC_PAYLOAD.patchRecord(id, b)),
    setValues: (id, values) => call("records.values.set", RPC_PAYLOAD.setValues(id, values)),
    trash: (id) => call("records.trash", byId("records.trash", id)),
    restore: (id) => call("records.restore", byId("records.restore", id)),
    deleteForever: (id) => call("records.deleteForever", byId("records.deleteForever", id)),
    backlinks: (id) => call("records.backlinks", RPC_PAYLOAD.backlinks(id)),
    database: (id) => call("databases.get", RPC_PAYLOAD.database(id)),
    query: (id, q) => call("databases.query", RPC_PAYLOAD.query(id, q)),
    createField: (dbId, b) => call("fields.create", RPC_PAYLOAD.createField(dbId, b)),
    patchField: (id, b) => call("fields.patch", RPC_PAYLOAD.patchField(id, b)),
    deleteField: (id) => call("fields.delete", RPC_PAYLOAD.deleteField(id)),
    createView: (dbId, b) => call("views.create", RPC_PAYLOAD.createView(dbId, b)),
    patchView: (id, b) => call("views.patch", RPC_PAYLOAD.patchView(id, b)),
    duplicateView: (id) => call("views.duplicate", RPC_PAYLOAD.duplicateView(id)),
    deleteView: (id) => call("views.delete", RPC_PAYLOAD.deleteView(id)),
    search: (q, opts = {}) => call("search.query", RPC_PAYLOAD.search(q, opts)),
    trashList: (spaceIds) => call("trash.list", trashPayload(spaceIds)),
    emptyTrash: (spaceIds) => call("trash.empty", trashPayload(spaceIds)),
    upload: async (file, recordId) => uploadAsset(call, file, recordId),
  };
}

/** Register the file (`assets.create`) → PUT straight to object storage via the presigned URL. */
export async function uploadAsset(
  call: (method: string, payload?: unknown) => Promise<unknown>,
  file: File,
  recordId?: string,
  put: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init),
): Promise<UploadResult> {
  const created = (await call("assets.create", RPC_PAYLOAD.assetsCreate(file, recordId))) as { id: string; url: string };
  const contentType = file.type || "application/octet-stream";
  const res = await put(created.url, { method: "PUT", headers: { "content-type": contentType }, body: file });
  if (!res.ok) throw new ApiError(res.status, "upload_failed", `Upload failed (${res.status})`);
  return { id: created.id, url: created.url };
}

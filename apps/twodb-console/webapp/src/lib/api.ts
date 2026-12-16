/** Thin typed client for the console's own control-plane API. Session cookies carry auth — no tokens here. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: "include", ...init });
  const text = await response.text();
  let body: any = text;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    /* non-JSON */
  }
  if (!response.ok)
    throw new ApiError(
      response.status,
      typeof body?.error === "string" ? body.error : "request_failed",
      body?.message ?? body?.error ?? `Request failed (${response.status})`,
    );
  return body as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

// --- Spaces -------------------------------------------------------------------------------------------------

export interface SpaceSummary {
  id: string;
  name: string;
  createdAt: string;
  isDefault: boolean;
  apiKeyCount: number;
  pluginIds: string[];
}

export const spacesApi = {
  list: (workspaceId: string) => request<{ spaces: SpaceSummary[] }>(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`),
  create: (workspaceId: string, name: string) => request<{ space: SpaceSummary }>("/api/spaces", json("POST", { workspaceId, name })),
  rename: (workspaceId: string, spaceId: string, name: string) =>
    request<{ space: Pick<SpaceSummary, "id" | "name" | "createdAt"> }>(`/api/spaces/${encodeURIComponent(spaceId)}`, json("PATCH", { workspaceId, name })),
  delete: (workspaceId: string, spaceId: string) =>
    request<{ ok: true }>(`/api/spaces/${encodeURIComponent(spaceId)}?workspaceId=${encodeURIComponent(workspaceId)}`, { method: "DELETE" }),
};

// --- Storage ------------------------------------------------------------------------------------------------

export type StorageRoot = "workspace" | "bucket";

export interface StorageInfo {
  root: StorageRoot;
  canWrite: boolean;
  bucket: string;
  endpoint: string;
  region: string;
  workspacePrefix: string;
}

export interface StorageEntry {
  /** Key relative to the browsed root. */
  key: string;
  name: string;
  size: number;
  lastModified: string | null;
}

export interface StorageListing {
  root: StorageRoot;
  prefix: string;
  folders: string[];
  objects: StorageEntry[];
  truncated: boolean;
  nextCursor: string | null;
}

export const storageApi = {
  info: (workspaceId: string, root: StorageRoot) =>
    request<StorageInfo>(`/api/storage/info?workspaceId=${encodeURIComponent(workspaceId)}${root === "bucket" ? "&root=bucket" : ""}`),
  list: (workspaceId: string, root: StorageRoot, prefix: string, cursor?: string | null) => {
    const params = new URLSearchParams({ workspaceId, prefix });
    if (root === "bucket") params.set("root", "bucket");
    if (cursor) params.set("cursor", cursor);
    return request<StorageListing>(`/api/storage/objects?${params}`);
  },
  /** Plain navigation: the endpoint streams the object with the session cookie and forces a download. */
  downloadUrl: (workspaceId: string, root: StorageRoot, key: string) => {
    const params = new URLSearchParams({ workspaceId, key, download: "1" });
    if (root === "bucket") params.set("root", "bucket");
    return `/api/storage/object?${params}`;
  },
  upload: (workspaceId: string, root: StorageRoot, key: string, file: File) => {
    const params = new URLSearchParams({ workspaceId, key });
    if (root === "bucket") params.set("root", "bucket");
    return request<{ ok: true; object: StorageEntry }>(`/api/storage/object?${params}`, {
      method: "PUT",
      headers: { "content-type": file.type || "application/octet-stream" },
      body: file,
    });
  },
  remove: (workspaceId: string, root: StorageRoot, key: string) => {
    const params = new URLSearchParams({ workspaceId, key });
    if (root === "bucket") params.set("root", "bucket");
    return request<{ ok: true }>(`/api/storage/object?${params}`, { method: "DELETE" });
  },
};

// --- Shell preferences ---------------------------------------------------------------------------------------

export type ShellPreferenceKey = "sidebar.favoriteApps";

/** Response for a preference the user has never set: `value` is `null` rather than an empty list, so the shell can tell
 *  "no choice yet" (show every app) apart from "chose none" (show nothing). */
export interface ShellPreference<T> {
  key: ShellPreferenceKey;
  workspaceId: string;
  value: T | null;
}

export const preferencesApi = {
  get: <T>(workspaceId: string, key: ShellPreferenceKey) =>
    request<ShellPreference<T>>(`/api/preferences/${key}?workspaceId=${encodeURIComponent(workspaceId)}`),
  set: <T>(workspaceId: string, key: ShellPreferenceKey, value: T) =>
    request<ShellPreference<T>>(`/api/preferences/${key}`, json("PUT", { workspaceId, value })),
};

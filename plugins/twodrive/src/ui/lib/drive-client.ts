import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

// Wire types (mirror src/server/domain.ts). The client executes the plugin's RPCs through the console host
// (`context.call`) — never fetch/cookies. File bytes ride inside JSON as base64.

export type BackendType = "s3" | "local";
export type EntryType = "file" | "folder";
export type PreviewType = "image" | "video" | "audio" | "pdf" | "text" | "archive" | "other";

export interface BackendDto {
  id: string;
  name: string;
  type: BackendType;
  enabled: boolean;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface StorageUsage {
  used: number;
  files: number;
  folders: number;
}

export interface VirtualStorageDto {
  id: string;
  backendId: string;
  name: string;
  prefix: string;
  isDefault: boolean;
  usage: StorageUsage;
  createdAt: string;
  updatedAt: string;
}

export interface EntryDto {
  id: string;
  path: string;
  name: string;
  type: EntryType;
  size: number;
  mimeType: string | null;
  previewType: PreviewType | null;
  etag: string | null;
  deleted: boolean;
  originalPath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShareDto {
  id: string;
  token: string;
  path: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface AppOverrideDto {
  id: string;
  appId: string;
  virtualStorageId: string;
  createdAt: string;
}

export interface AccessKeyDto {
  id: string;
  accessKeyId: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface FileContentDto {
  contentBase64: string;
  contentType: string;
  size: number;
  name: string;
  etag: string | null;
}

/** Error thrown by the host transport: `call` rejects with an Error whose message is the error code. */
export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function createDriveClient(context: ConsolePluginContext) {
  const call = async <T>(method: string, payload: unknown = {}): Promise<T> => {
    try {
      return await context.call<T>(method, payload);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause ?? "error");
      throw new ApiError(message, message);
    }
  };

  return {
    // --- backends + storages (sidebar tree) ---
    listTree: () => call<{ backends: BackendDto[]; storages: VirtualStorageDto[] }>("backends.list"),
    createBackend: (input: { name: string; type: BackendType; config: Record<string, unknown>; skipTest?: boolean }) =>
      call<BackendDto>("backends.create", input),
    updateBackend: (id: string, patch: { name?: string; enabled?: boolean; config?: Record<string, unknown> }) =>
      call<BackendDto>("backends.update", { id, ...patch }),
    deleteBackend: (id: string) => call<{ ok: boolean }>("backends.delete", { id }),
    testBackend: (id: string) => call<{ ok: boolean; error?: string }>("backends.test", { id }),
    createStorage: (input: { name: string; backendId?: string; prefix?: string; setAsDefault?: boolean }) => call<VirtualStorageDto>("storages.create", input),
    updateStorage: (id: string, patch: { name?: string; setAsDefault?: boolean }) => call<VirtualStorageDto>("storages.update", { id, ...patch }),
    deleteStorage: (id: string, hardDelete: boolean) => call<{ ok: boolean }>("storages.delete", { id, hardDelete }),
    setDefaultStorage: (id: string | null) => call<{ id: string | null }>("storages.setDefault", { id }),

    // --- entries ---
    listEntries: (storageId: string, path: string, trash = false) => call<{ entries: EntryDto[] }>("entries.list", { storageId, path, trash }),
    createFolder: (storageId: string, path: string) => call<EntryDto>("folders.create", { storageId, path }),
    uploadFile: (storageId: string, path: string, contentBase64: string, contentType?: string) =>
      call<EntryDto>("entries.upload", { storageId, path, contentBase64, contentType }),
    downloadFile: (storageId: string, path: string) => call<FileContentDto>("entries.download", { storageId, path }),
    renameEntry: (storageId: string, path: string, newName: string) => call<EntryDto>("entries.rename", { storageId, path, newName }),
    moveEntry: (storageId: string, from: string, to: string) => call<{ ok: boolean }>("entries.move", { storageId, from, to }),
    copyEntry: (storageId: string, from: string, to: string) => call<{ ok: boolean }>("entries.copy", { storageId, from, to }),
    trashEntries: (storageId: string, paths: string[]) => call<{ ok: boolean }>("entries.trash", { storageId, paths }),
    restoreEntries: (storageId: string, ids: string[]) => call<{ ok: boolean }>("entries.restore", { storageId, ids }),
    purgeEntries: (storageId: string, paths: string[]) => call<{ ok: boolean; deleted: number }>("entries.purge", { storageId, paths }),
    emptyTrash: (storageId: string) => call<{ ok: boolean; deleted: number }>("entries.emptyTrash", { storageId }),
    searchFiles: (storageId: string, query: string) => call<{ entries: EntryDto[] }>("entries.search", { storageId, query }),
    recentFiles: (storageId: string, limit = 8) => call<{ entries: EntryDto[] }>("entries.recent", { storageId, limit }),

    // --- shares ---
    createShare: (storageId: string, path: string) => call<{ token: string; url: string; expiresAt: string | null }>("shares.create", { storageId, path }),
    listShares: (storageId: string) => call<{ shares: ShareDto[] }>("shares.list", { storageId }),
    revokeShare: (storageId: string, token: string) => call<{ ok: boolean }>("shares.revoke", { storageId, token }),

    // --- app overrides + access keys ---
    listAppOverrides: () => call<{ overrides: AppOverrideDto[] }>("overrides.list"),
    setAppOverride: (appId: string, storageId: string | null) => call<{ ok: boolean }>("overrides.set", { appId, storageId }),
    listAccessKeys: (storageId: string) => call<{ keys: AccessKeyDto[] }>("accessKeys.list", { storageId }),
    createAccessKey: (storageId: string, label?: string) =>
      call<{ id: string; accessKeyId: string; secretAccessKey: string; label: string }>("accessKeys.create", { storageId, label }),
    deleteAccessKey: (storageId: string, id: string) => call<{ ok: boolean }>("accessKeys.delete", { storageId, id }),
  };
}

export type DriveClient = ReturnType<typeof createDriveClient>;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** `Blob` → base64 without Node's Buffer (the UI runs in the browser). Chunked to avoid call-stack limits. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

export function fileToBase64(file: Blob): Promise<string> {
  return file.arrayBuffer().then((buffer) => bytesToBase64(new Uint8Array(buffer)));
}

/** Saves base64 content as a download in the browser. */
export function saveBase64(content: FileContentDto): void {
  const url = URL.createObjectURL(new Blob([base64ToBytes(content.contentBase64) as BlobPart], { type: content.contentType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = content.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Data URL for `<img>` thumbnails (small images only — the whole file is fetched). */
export const thumbnailUrl = (content: FileContentDto): string => `data:${content.contentType};base64,${content.contentBase64}`;

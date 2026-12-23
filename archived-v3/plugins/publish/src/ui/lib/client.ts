import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export interface Site {
  id: string;
  spaceId: string;
  name: string;
  slug: string;
  activeVersionId: string | null;
  activeVersionNumber: number | null;
  domains: string[];
  hosts: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ServingConfig {
  spa?: boolean;
  cleanUrls?: boolean;
  trailingSlash?: boolean;
  rewrites?: { source: string; destination: string }[];
  redirects?: { source: string; destination: string; type?: 301 | 302 | 307 | 308 }[];
  headers?: { source: string; headers: { key: string; value: string }[] }[];
  notFoundPage?: string;
}

export interface Version {
  id: string;
  siteId: string;
  number: number;
  status: "draft" | "final";
  message: string | null;
  config: ServingConfig;
  fileCount: number;
  totalBytes: number;
  createdAt: string;
  finalizedAt: string | null;
  active?: boolean;
}

export interface Settings {
  sitesDomain: string;
  maxFiles: number;
  maxFileMb: number;
  maxVersionMb: number;
  maxZipMb: number;
  siteUrl: string;
  cache?: { files: number; bytes: number };
}

export interface FileSummary {
  path: string;
  size: number;
  contentType: string;
  sha256: string;
}

export interface SiteFile {
  path: string;
  contentType: string;
  size: number;
  sha256: string;
  encoding: "utf8" | "base64";
  content: string;
}

export interface ZipUploadUrl {
  uploadUrl: string;
  zipKey: string;
  expiresAt: string;
  headers: Record<string, string>;
}

export function createPublishClient(host: ConsolePluginContext) {
  const call = <T>(method: string, payload: unknown = {}) => host.call<T>(method, payload);
  return {
    listSites: (spaceId: string) => call<Site[]>("sites.list", { spaceId }),
    getSite: (siteId: string) => call<Site>("sites.get", { siteId }),
    createSite: (input: { spaceId: string; name: string; slug?: string; domains?: string[] }) => call<Site>("sites.create", input),
    renameSite: (siteId: string, name: string) => call<Site>("sites.rename", { siteId, name }),
    deleteSite: (siteId: string) => call<{ ok: boolean }>("sites.delete", { siteId }),
    addDomain: (siteId: string, host: string) => call<Site>("sites.addDomain", { siteId, host }),
    removeDomain: (siteId: string, host: string) => call<Site>("sites.removeDomain", { siteId, host }),

    listVersions: (siteId: string) => call<Version[]>("versions.list", { siteId }),
    createVersion: (siteId: string, fromVersionId?: string | null, message?: string) =>
      call<Version>("versions.create", { siteId, fromVersionId: fromVersionId ?? null, message: message ?? null }),
    getVersion: (siteId: string, versionId: string) => call<Version>("versions.get", { siteId, versionId }),
    deleteVersion: (siteId: string, versionId: string) => call<{ ok: boolean }>("versions.delete", { siteId, versionId }),
    setConfig: (siteId: string, versionId: string, config: ServingConfig) => call<Version>("versions.setConfig", { siteId, versionId, config }),
    finalize: (siteId: string, versionId: string, activate: boolean) => call<Version>("versions.finalize", { siteId, versionId, activate }),
    activate: (siteId: string, versionId: string) => call<Version>("versions.activate", { siteId, versionId }),
    deleteFile: (siteId: string, versionId: string, path: string) => call<Version>("versions.deleteFile", { siteId, versionId, path }),
    listFiles: (siteId: string, versionId: string) => call<FileSummary[]>("versions.listFiles", { siteId, versionId }),
    getFile: (siteId: string, versionId: string, path: string) => call<SiteFile>("versions.getFile", { siteId, versionId, path }),
    putFiles: (siteId: string, versionId: string, files: { path: string; content?: string; contentBase64?: string; contentType?: string }[]) =>
      call<Version & { written: number }>("versions.putFiles", { siteId, versionId, files }),

    zipUploadUrl: (siteId: string) => call<ZipUploadUrl>("versions.zipUploadUrl", { siteId }),
    uploadZip: (siteId: string, zipBase64: string, message?: string) => call<Version>("versions.uploadZip", { siteId, zipBase64, message }),
    uploadZipByKey: (siteId: string, zipKey: string, message?: string) => call<Version>("versions.uploadZip", { siteId, zipKey, message }),

    publishPages: (siteId: string, pages: { path: string; content: string }[], message?: string) => call<Version>("pages.publish", { siteId, pages, message }),

    getSettings: () => call<Settings>("settings.get"),
    updateSettings: (patch: Partial<Omit<Settings, "siteUrl" | "cache">>) => call<Settings>("settings.update", patch),
  };
}

/** Space names are console-owned metadata, not plugin domain data. */
export async function listSpaces(workspaceId: string): Promise<{ id: string; name: string }[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new Error("Unable to load Spaces");
  const body = (await response.json()) as { spaces?: { id: string; name: string }[] };
  return body.spaces ?? [];
}

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
};

export const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");

/** Reads a picked file into base64 without loading it through a data URL. */
export const fileToBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });

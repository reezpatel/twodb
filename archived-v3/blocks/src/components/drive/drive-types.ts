export type DriveBackendType = "s3" | "local";

export interface DriveEntry {
  id: string;
  path: string;
  name: string;
  type: "file" | "folder";
  size: number;
  updatedAt: string;
  previewType?: string | null;
  originalPath?: string | null;
}

export interface DriveStorage {
  id: string;
  name: string;
  isDefault: boolean;
  used: number;
  files?: number;
  folders?: number;
}

export interface DriveBackend {
  id: string;
  name: string;
  type: DriveBackendType;
  enabled: boolean;
  /** Secondary line, e.g. "bucket · endpoint". */
  summary?: string;
  storages: DriveStorage[];
}

export type DriveFileKind = "folder" | "pdf" | "doc" | "sheet" | "image";

/** Classify an entry for icon + type filter. */
export function driveFileKind(entry: Pick<DriveEntry, "type" | "name" | "previewType">): DriveFileKind {
  if (entry.type === "folder") return "folder";
  if (entry.previewType === "image") return "image";
  if (entry.previewType === "pdf") return "pdf";
  if (entry.previewType === "text") return "doc";
  const ext = entry.name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "pdf";
  if (["xls", "xlsx", "csv"].includes(ext)) return "sheet";
  return "doc";
}

export const DRIVE_KIND_LABEL: Record<DriveFileKind, string> = {
  folder: "Folder",
  pdf: "PDF",
  doc: "Document",
  sheet: "Spreadsheet",
  image: "Image",
};

export type DriveView = "files" | "trash" | "settings";

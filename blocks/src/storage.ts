export type StorageFileKind = "archive" | "audio" | "code" | "document" | "folder" | "image" | "other" | "pdf" | "presentation" | "spreadsheet" | "video";
export type StorageUsageStatus = "ok" | "warning" | "critical" | "over";
export interface StorageThresholds { warning?: number; critical?: number }
export function storageShare(used: number, limit: number): number { return Number.isFinite(used) && Number.isFinite(limit) && limit > 0 ? Math.max(0, used) / limit * 100 : 0; }
export function storageStatus(used: number, limit: number, { warning = 80, critical = 95 }: StorageThresholds = {}): StorageUsageStatus {
  const share = storageShare(used, limit);
  return share > 100 ? "over" : share >= critical ? "critical" : share >= warning ? "warning" : "ok";
}
const units = ["B", "KiB", "MiB", "GiB", "TiB"];
/** Bytes using the 1,024-unit convention used by operating systems. */
export function formatStorageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  let value = bytes / 1024 ** exponent;
  if (Math.round(value) >= 1024 && exponent < units.length - 1) { exponent++; value /= 1024; }
  return `${value.toLocaleString("en-US", { maximumFractionDigits: exponent > 0 && value < 100 ? 1 : 0 })} ${units[exponent]}`;
}
const extensions: Record<string, StorageFileKind> = { "7z": "archive", zip: "archive", rar: "archive", tar: "archive", gz: "archive", aac: "audio", flac: "audio", m4a: "audio", mp3: "audio", ogg: "audio", wav: "audio", avi: "video", mkv: "video", mov: "video", mp4: "video", webm: "video", avif: "image", bmp: "image", gif: "image", heic: "image", jpeg: "image", jpg: "image", png: "image", svg: "image", tif: "image", tiff: "image", webp: "image", c: "code", cpp: "code", css: "code", go: "code", html: "code", java: "code", js: "code", json: "code", jsx: "code", php: "code", py: "code", rb: "code", rs: "code", sh: "code", sql: "code", swift: "code", ts: "code", tsx: "code", xml: "code", yaml: "code", yml: "code", csv: "spreadsheet", numbers: "spreadsheet", ods: "spreadsheet", tsv: "spreadsheet", xls: "spreadsheet", xlsx: "spreadsheet", key: "presentation", odp: "presentation", ppt: "presentation", pptx: "presentation", doc: "document", docx: "document", md: "document", odt: "document", pages: "document", rtf: "document", txt: "document", pdf: "pdf" };
export function storageFileKind(name: string, type = ""): StorageFileKind {
  if (name.endsWith("/")) return "folder";
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (Object.hasOwn(extensions, extension)) return extensions[extension]!;
  const mime = (type || name).toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime === "application/pdf") return "pdf";
  if (/spreadsheet|ms-excel|^text\/(csv|tab-separated-values)$/.test(mime)) return "spreadsheet";
  if (/presentation|ms-powerpoint/.test(mime)) return "presentation";
  if (/zip|compressed|x-tar|x-rar|gzip|x-7z/.test(mime)) return "archive";
  if (/json|javascript|typescript|^text\/(html|css|xml)$|^application\/xml$/.test(mime)) return "code";
  if (/wordprocessing|msword|opendocument\.text|^text\//.test(mime)) return "document";
  return "other";
}
export function storageKindForFile(kind: StorageFileKind, shown: StorageFileKind[]): StorageFileKind {
  if (shown.includes(kind)) return kind;
  const family = kind === "pdf" || kind === "presentation" || kind === "spreadsheet" ? "document" : undefined;
  return family && shown.includes(family) ? family : "other";
}

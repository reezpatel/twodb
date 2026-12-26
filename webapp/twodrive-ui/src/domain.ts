import { HostError } from "@twodb/app-kit/lib";
import type { DriveInfo, NodeInfo, NodeSort, Page, PublicLinkInfo } from "./api/twodrive.ts";

/** Browser-only conveniences derived from the generated Rust contract. */
export type DriveId = DriveInfo["id"];
export type NodeId = NodeInfo["id"];
export type SortKey = NodeSort;
export type SortDirection = "asc" | "desc";
export type NodePage = Page;
export type { CreatedPublicLink as PublicLinkCreated } from "./api/twodrive.ts";

export const TRASH_DAYS = 30;
export const MAX_PUBLIC_DAYS = 90;
export const MAX_NAME_BYTES = 255;

export function cleanName(value: string, label = "Name"): string {
  const name = value.trim().normalize("NFC");
  if (!name) throw new HostError("twodrive.invalid_name", `${label} is required.`);
  if (name === "." || name === ".." || /[/\\\0-\x1f\x7f]/.test(name)) throw new HostError("twodrive.invalid_name", `${label} cannot contain slashes, control characters, or be “.” or “..”.`);
  if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) throw new HostError("twodrive.invalid_name", `${label} must be at most 255 UTF-8 bytes.`);
  return name;
}

export function relativeParts(path: string): string[] {
  const parts = path.replaceAll("\\", "/").split("/").filter(Boolean).map((part) => cleanName(part));
  if (!parts.length) throw new HostError("twodrive.invalid_path", "The item has no usable name.");
  if (parts.length > 33) throw new HostError("twodrive.too_deep", "A folder can be at most 32 levels below its drive.");
  return parts;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unit]}`;
}

export function formatDate(timestamp: number | null | undefined): string {
  if (!timestamp) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(timestamp);
}

export function daysLeft(trashedAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((trashedAt + TRASH_DAYS * 86_400_000 - now) / 86_400_000));
}

export function publicLinkState(link: PublicLinkInfo, now = Date.now()): "active" | "expired" | "revoked" {
  if (link.revoked_at) return "revoked";
  if (link.expires_at !== null && link.expires_at <= now) return "expired";
  return "active";
}

export function publicExpiry(days: number | null, now = Date.now()): number | null {
  if (days === null) return null;
  if (!Number.isInteger(days) || days < 1 || days > MAX_PUBLIC_DAYS) throw new HostError("twodrive.invalid_expiry", "Choose an expiry from 1 to 90 days, or no expiry.");
  return now + days * 86_400_000;
}

export type PreviewKind = "image" | "text" | "pdf" | "audio" | "video" | "download";
export function previewKind(node: Pick<NodeInfo, "kind" | "mime" | "name">): PreviewKind {
  if (node.kind === "folder") return "download";
  const mime = node.mime.toLowerCase().split(";")[0] ?? "";
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) return "image";
  if (mime === "application/pdf" || (!mime || mime === "application/octet-stream") && /\.pdf$/i.test(node.name)) return "pdf";
  if (/^text\/(plain|csv|tab-separated-values)$/.test(mime) || /^(application|text)\/(json|javascript|typescript|x-yaml|yaml)$/.test(mime) || /\.(md|txt|json|jsonl|js|jsx|ts|tsx|css|ya?ml|toml|rs|py|sh|sql|csv|log)$/i.test(node.name)) return "text";
  if (/^audio\//.test(mime)) return "audio";
  if (/^video\//.test(mime)) return "video";
  return "download";
}

export function operationKey(prefix: string): string {
  const id = globalThis.crypto?.randomUUID?.() ?? globalThis.crypto?.getRandomValues?.(new Uint32Array(4)).join("-");
  if (!id) throw new HostError("twodrive.no_randomness", "This browser cannot make a safe operation id. Use a current browser over HTTPS.");
  return `${prefix}:${id}`;
}

export function totalProgress(done: number, total: number): number | undefined {
  return total > 0 ? Math.min(1, Math.max(0, done / total)) : undefined;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

export function isCancel(error: unknown): boolean {
  return error instanceof Error && ("code" in error && error.code === "cancelled" || error.name === "AbortError");
}

export function canEdit(role: string, readOnly = false): boolean {
  return !readOnly && role !== "view";
}

export const bytes = (value: number, precision = 1): string => {
  if (!Number.isFinite(value) || value < 0) return "—";
  if (value === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const result = value / 1024 ** index;
  return `${result.toFixed(index === 0 || result >= 100 ? 0 : precision)} ${units[index]}`;
};

export const number = (value: number): string => new Intl.NumberFormat("en", { notation: value >= 1_000_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);

export const date = (timestamp: number | null | undefined): string => timestamp ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(timestamp) : "Never";

export const shortDate = (timestamp: number): string => new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(timestamp);

export function relativeTime(timestamp: number | null | undefined, now = Date.now()): string {
  if (!timestamp) return "Never";
  const seconds = Math.round((timestamp - now) / 1000);
  const absolute = Math.abs(seconds);
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (absolute < 60) return formatter.format(seconds, "second");
  if (absolute < 3600) return formatter.format(Math.round(seconds / 60), "minute");
  if (absolute < 86_400) return formatter.format(Math.round(seconds / 3600), "hour");
  return formatter.format(Math.round(seconds / 86_400), "day");
}

export const expiryLabel = (timestamp: number | null, now = Date.now()): string => {
  if (!timestamp) return "Permanent";
  if (timestamp <= now) return `Expired ${relativeTime(timestamp, now)}`;
  return `Expires ${relativeTime(timestamp, now)}`;
};

export const slugify = (name: string): string => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);

export function normalizeHostname(value: string): string {
  const host = value.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.includes("://") || /[/?#@:*\\]/.test(host) || host.length > 253 || !/^[a-z0-9.-]+$/.test(host)) throw new Error("Enter one hostname, without a URL, path, port or wildcard.");
  const labels = host.split(".");
  if (labels.length < 2 || labels.some((label) => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) throw new Error("Enter a valid apex domain or subdomain, such as www.example.com.");
  return host;
}

export const percent = (part: number): string => `${Math.round(Math.max(0, Math.min(1, part)) * 100)}%`;

export function rangeOf(value: string, now = Date.now()): { from: number; to: number; label: string } {
  const hours = value === "24h" ? 24 : value === "7d" ? 24 * 7 : 24 * 30;
  return { from: now - hours * 3_600_000, to: now, label: value === "24h" ? "Last 24 hours" : value === "7d" ? "Last 7 days" : "Last 30 days" };
}

/** A site route always carries exactly its explicit space. Other screen-local filters never leak between sections. */
export function sitePath(pathname: string, space: string | null | undefined, suffix = ""): string {
  const base = pathname.split("/").slice(0, 3).join("/");
  const path = `${base}${suffix ? `/${suffix.replace(/^\/+/, "")}` : ""}`;
  return space ? `${path}?space=${encodeURIComponent(space)}` : path;
}

/** Change one filter while retaining the rest of the route's scope and filter state. */
export function withQuery(search: string, changes: Record<string, string | null | undefined>): string {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * Effective upload preflight limits. `limits` is the Rust settings view model;
 * the flat fallback keeps the current development mock usable during the API migration.
 */
export function uploadLimits(settings: unknown): { maxFiles: number; maxFileBytes: number; maxTotalBytes: number } | null {
  if (!settings || typeof settings !== "object") return null;
  const source = settings as { limits?: { files_per_release?: unknown; file_bytes?: unknown; release_bytes?: unknown }; max_files_per_deploy?: unknown; max_file_bytes?: unknown; max_deploy_bytes?: unknown };
  const nested = source.limits;
  const maxFiles = nested?.files_per_release ?? source.max_files_per_deploy;
  const maxFileBytes = nested?.file_bytes ?? source.max_file_bytes;
  const maxTotalBytes = nested?.release_bytes ?? source.max_deploy_bytes;
  if (typeof maxFiles !== "number" || typeof maxFileBytes !== "number" || typeof maxTotalBytes !== "number") return null;
  return { maxFiles, maxFileBytes, maxTotalBytes };
}

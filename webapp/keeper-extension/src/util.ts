import { KeeperApiError } from "./api/client";
import type { BookmarkTreeNode } from "./platform/chrome";

export function randomId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${prefix}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function nowIso(time = Date.now()): string { return new Date(time).toISOString(); }

/** User-visible capture is restricted to ordinary web pages. Never normalize identity by URL. */
export function safeWebUrl(value: string): string {
  if (value.length > 8192 || /[\u0000-\u001f\u007f]/.test(value)) throw new KeeperApiError("keeper.url_unsupported", "Only ordinary HTTP(S) pages can be saved.");
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new KeeperApiError("keeper.url_unsupported", "Enter a complete HTTP(S) URL."); }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) {
    throw new KeeperApiError("keeper.url_unsupported", "Only ordinary HTTP(S) pages can be saved.");
  }
  return parsed.href;
}

export function safeHubOrigin(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new KeeperApiError("keeper.invalid", "Enter the full HTTPS hub URL."); }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && local)) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new KeeperApiError("keeper.invalid", "Use an HTTPS hub origin without a path, query or fragment.");
  }
  return url.origin;
}

export function boundedText(value: string, max: number): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max);
}

export function chromeNode(node: BookmarkTreeNode, parentId: string | null, position: number): {
  chrome_id: string; kind: "folder" | "bookmark"; parent_chrome_id: string | null; title: string; url: string | null; position: number; added_at: number | null; present: boolean;
} {
  return {
    chrome_id: node.id,
    kind: node.url === undefined ? "folder" : "bookmark",
    parent_chrome_id: parentId,
    title: boundedText(node.title ?? "", 2048),
    url: node.url === undefined ? null : node.url,
    position,
    added_at: node.dateAdded ?? null,
    present: true,
  };
}

export function hostLabel(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Saved link"; }
}

export function sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new KeeperApiError("aborted", "The request was cancelled.")); }, { once: true });
  });
}

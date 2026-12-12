import type { Changes, Config, PushOp, RemoteApi } from "../sync/types.js";
import type { BoardDto, BookmarkDto, BookmarkFolderDto, InkeepSettings, PinDto } from "./contracts.js";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "http_error") {
    super(message);
  }
  get requiresReconnect() { return this.status === 401 || this.status === 403; }
  get retryable() { return this.status === 429 || this.status >= 500; }
}

export function normalizeBase(value: string): string {
  const raw = value.trim().replace(/\/+$/, "");
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Enter your full Console URL, without credentials or query parameters");
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Use HTTPS except for local development");
  return raw;
}

export async function call<T>(cfg: Pick<Config, "base" | "apiKey">, path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${normalizeBase(cfg.base)}/apps/inkeep${path}`, {
      ...init,
      cache: "no-store",
      headers: { authorization: `Bearer ${cfg.apiKey}`, ...(init?.body ? { "content-type": "application/json" } : {}), ...(init?.headers ?? {}) },
    });
  } catch (cause) {
    throw new ApiError(0, `Console unavailable: ${cause instanceof Error ? cause.message : String(cause)}`, "network_error");
  }
  const text = await res.text();
  let body: any = text;
  try { body = text ? JSON.parse(text) : {}; } catch { /* diagnostics below */ }
  if (!res.ok) {
    const error = typeof body?.error === "object" ? body.error : undefined;
    const detail = error?.message ?? (typeof body?.error === "string" ? body.error : res.statusText || "Request failed");
    throw new ApiError(res.status, detail, error?.code ?? "http_error");
  }
  return body as T;
}

export function remoteApi(cfg: Config): RemoteApi {
  return {
    changes: (since) => call<Changes>(cfg, `/sync/changes?since=${encodeURIComponent(String(since))}`),
    push: async (ops: PushOp[]) => {
      const errors: { index: number; error: string }[] = [];
      for (let i = 0; i < ops.length; i += 200) {
        const r = await call<{ errors: { index: number; error: string }[] }>(cfg, "/sync/push", { method: "POST", body: JSON.stringify({ ops: ops.slice(i, i + 200) }) });
        for (const e of r.errors) errors.push({ index: e.index + i, error: e.error });
      }
      return { errors };
    },
  };
}

export const inkeepApi = {
  folders: (cfg: Config) => call<BookmarkFolderDto[]>(cfg, "/bookmark-folders"),
  boards: (cfg: Config) => call<BoardDto[]>(cfg, "/boards"),
  settings: (cfg: Config) => call<InkeepSettings>(cfg, "/settings"),
  bookmarks: (cfg: Config, folderId: string) => call<BookmarkDto[]>(cfg, `/bookmarks?folderId=${encodeURIComponent(folderId)}`),
  saveBookmark: (cfg: Config, input: { url: string; title?: string; folderId: string | null }) =>
    call<BookmarkDto>(cfg, "/bookmarks", { method: "POST", body: JSON.stringify(input) }),
  savePin: (cfg: Config, input: { url: string; title?: string; boardId: string; note?: string }) =>
    call<PinDto>(cfg, "/pins", { method: "POST", body: JSON.stringify(input) }),
};

export async function validateConnection(cfg: Config): Promise<void> {
  const [feed, settings] = await Promise.all([remoteApi(cfg).changes(0), inkeepApi.settings(cfg)]);
  if (!Array.isArray(feed.folders) || !Array.isArray(feed.bookmarks) || typeof feed.rev !== "number" || typeof settings.defaultBoardId !== "string" && settings.defaultBoardId !== null)
    throw new ApiError(400, "This Console does not expose a compatible Inkeep extension API", "incompatible_api");
}

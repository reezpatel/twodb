// Thin client over the Layer plugin RPCs — executed by the console host (`context.call`).
// Icons and assets are binary streams: they go through the console gateway's declared HTTP routes
// (`/apps/<plugin-id>/icons/...`, `/apps/<plugin-id>/assets/...`), authenticated by the session cookie.
//
// The installed plugin id is not fixed ("layer" is only the default): a console may stage the same build
// under another id (integration tests, side-by-side installs). The view tells the client its id once at
// mount (`setPluginId(host.pluginId)`); every URL below is derived from it.
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import type { Board, BoardGroup, Item, Op, BatchResult } from "../../shared/model.js";

export const DEFAULT_PLUGIN_ID = "layer";
let pluginId = DEFAULT_PLUGIN_ID;
/** Installed id of this plugin view — call once at mount with the host's `pluginId`. */
export function setPluginId(id: string | undefined) {
  pluginId = id?.trim() || DEFAULT_PLUGIN_ID;
}
export const getPluginId = () => pluginId;
/** Gateway prefix of this plugin's declared HTTP routes (cookie session). */
export const BASE = () => `/apps/${encodeURIComponent(pluginId)}`;

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Space {
  id: string;
  name: string;
}

export interface IconHit {
  id: string;
  set: string;
  name: string;
}

interface Dependencies {
  call<T = unknown>(method: string, payload?: unknown): Promise<T>;
}

/** `GET /api/spaces` — the console's own endpoint (the plugin UI runs on the console origin). */
async function listSpaces(workspaceId: string): Promise<Space[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new ApiError("spaces_unavailable", "Unable to load Spaces");
  const body = (await response.json()) as { spaces?: Space[] };
  return body.spaces ?? [];
}

export const layerClient = {
  spaces: (workspaceId: string) => listSpaces(workspaceId),
  listBoards: (call: Dependencies["call"], spaceId?: string) =>
    call<{ boards: Board[]; groups: BoardGroup[] }>("boards.list", spaceId ? { spaceId } : {}),
  createBoard: (
    call: Dependencies["call"],
    b: { name: string; kind: "diagram" | "doc"; groupId?: string; groupName?: string; spaceId?: string },
  ) => call<Board>("boards.create", b),
  getBoard: (call: Dependencies["call"], id: string) =>
    call<{ board: Board; items: Item[]; doc: { markdown: string; version: number } | null }>("boards.get", { id }),
  updateBoard: (call: Dependencies["call"], id: string, patch: { name?: string; description?: string }) =>
    call<Board>("boards.update", { id, ...patch }),
  deleteBoard: (call: Dependencies["call"], id: string) => call<{ ok: true }>("boards.delete", { id }),
  applyOps: (call: Dependencies["call"], boardId: string, ops: Op[], label?: string) =>
    call<BatchResult>("ops.apply", { id: boardId, ops, label }),
  searchIcons: (q: string, set?: string) =>
    fetch(`${BASE()}/icons/search?q=${encodeURIComponent(q)}${set ? `&set=${set}` : ""}&limit=60`, { credentials: "include" }).then(async (r) => {
      if (!r.ok) throw new ApiError("icons_unavailable", "Icon search failed");
      return (await r.json()) as { icons: IconHit[] };
    }),
  relayout: (call: Dependencies["call"], boardId: string, direction: "LR" | "TB") =>
    call<{ seq: number; warnings: string[]; inverse?: Op[] }>("build.relayout", { id: boardId, direction, label: "Tidy up" }),
  catalog: (call: Dependencies["call"]) => call<unknown>("catalog.get", {}),
  /** "logos:aws-lambda" → URL of its SVG (served by the plugin through the gateway, cookie-authenticated). */
  iconUrl(id: string, color?: string): string {
    const [set, name] = id.split(":");
    return `${BASE()}/icons/${set}/${name}${color ? `?color=${encodeURIComponent(color)}` : ""}`;
  },
  assetUrl(assetId: string): string {
    return `${BASE()}/assets/${assetId}`;
  },
  /** Uploads an image through the gateway's declared multipart route (cookie session). */
  async uploadAsset(boardId: string, file: File): Promise<{ id: string; contentType: string; size: number; name: string }> {
    const fd = new FormData();
    fd.append("file", file);
    const response = await fetch(`${BASE()}/boards/${encodeURIComponent(boardId)}/assets`, { method: "POST", credentials: "include", body: fd });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: { message?: string; code?: string } };
      throw new ApiError(body.error?.code ?? "upload_failed", body.error?.message ?? `Upload failed (${response.status})`);
    }
    return response.json();
  },
  /** Board socket: the console's authenticated plugin WS proxy (workspace query params + cookie session). */
  wsUrl(boardId: string, workspaceId: string, spaceIds: readonly string[]): string {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const spaces = spaceIds.length ? `&spaceIds=${encodeURIComponent(spaceIds.join(","))}` : "";
    return `${proto}://${window.location.host}/api/plugin-ws/${encodeURIComponent(pluginId)}/boards/${boardId}/ws?workspaceId=${encodeURIComponent(workspaceId)}${spaces}`;
  },
};

/** Binds the host call transport once per mounted view. */
export function createClient(context: ConsolePluginContext) {
  const call = async <T>(method: string, payload?: unknown): Promise<T> => {
    try {
      return await context.call<T>(method, payload);
    } catch (cause) {
      // the host rejects with an Error whose message is the plugin error code
      const code = cause instanceof Error ? cause.message : String(cause ?? "error");
      throw new ApiError(code, code);
    }
  };
  return {
    call,
    listBoards: (spaceId?: string) => layerClient.listBoards(call, spaceId),
    createBoard: (b: { name: string; kind: "diagram" | "doc"; groupId?: string; groupName?: string; spaceId?: string }) =>
      layerClient.createBoard(call, b),
    getBoard: (id: string) => layerClient.getBoard(call, id),
    updateBoard: (id: string, patch: { name?: string; description?: string }) => layerClient.updateBoard(call, id, patch),
    deleteBoard: (id: string) => layerClient.deleteBoard(call, id),
    applyOps: (boardId: string, ops: Op[], label?: string) => layerClient.applyOps(call, boardId, ops, label),
    relayout: (boardId: string, direction: "LR" | "TB") => layerClient.relayout(call, boardId, direction),
    catalog: () => layerClient.catalog(call),
    spaces: () => layerClient.spaces(context.workspaceId),
  };
}

export type LayerClient = ReturnType<typeof createClient>;


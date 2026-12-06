import { useCallback, useMemo } from "react";
import { useToolkit } from "../lib/toolkit-context.js";

/**
 * Nav ids: "connectors" | "mcp" | "twodb" | "instance:<id>" | "mcp:<id>". The host owns history
 * and the router — this maps the plugin-relative routePath onto the same nav model the standalone
 * app used (and serializes selections back to it).
 */
export type ToolkitView = { page: "connectors" | "mcp" | "twodb"; id: string | null };

export function idToPath(id: string): string {
  if (id.startsWith("instance:")) return `/connectors/${encodeURIComponent(id.slice("instance:".length))}`;
  if (id.startsWith("mcp:")) return `/mcp/${encodeURIComponent(id.slice("mcp:".length))}`;
  return id === "mcp" || id === "twodb" ? `/${id}` : "/connectors";
}

export function pathToId(path: string): string {
  const segments = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (segments[0] === "mcp" && segments[1]) return `mcp:${segments[1]}`;
  if (segments[0] === "mcp") return "mcp";
  if (segments[0] === "twodb") return "twodb";
  if (segments[0] === "connectors" && segments[1]) return `instance:${segments[1]}`;
  return "connectors";
}

export function parse(id: string): ToolkitView {
  if (id.startsWith("instance:")) return { page: "connectors", id: id.slice("instance:".length) };
  if (id.startsWith("mcp:")) return { page: "mcp", id: id.slice("mcp:".length) };
  return { page: id === "mcp" || id === "twodb" ? id : "connectors", id: null };
}

export function useToolkitNav() {
  const { context, navigate } = useToolkit();
  const activeId = pathToId(context.routePath ?? "/");
  const view = useMemo(() => parse(activeId), [activeId]);
  const select = useCallback((id: string) => navigate(idToPath(id)), [navigate]);
  return { activeId, view, select };
}


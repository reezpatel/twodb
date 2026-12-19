import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { useCallback, useMemo } from "react";
import type { ViewKind } from "../state/InkeepProvider";

/** Canonical Console pin URL: /boards/:boardId?pin=:pinId, or /?pin=:pinId for All pins. */
export function pinRoute(boardId: string | undefined, pinId?: string): string {
  const path = boardId ? `/boards/${encodeURIComponent(boardId)}` : "/";
  const query = pinId ? `?pin=${encodeURIComponent(pinId)}` : "";
  return `${path}${query}`;
}

function pathFromRoute(routePath?: string): string {
  return routePath?.split(/[?#]/)[0] || "/";
}

export function viewFromRoute(routePath?: string): ViewKind {
  const path = pathFromRoute(routePath).replace(/\/+$/, "") || "/";
  if (path === "/bookmarks") return { kind: "bookmarks" };
  if (path === "/settings") return { kind: "settings" };
  if (path === "/deleted") return { kind: "deleted" };
  const match = path.match(/^\/boards\/([^/]+)$/);
  if (!match) return { kind: "all" };
  try {
    return { kind: "board", boardId: decodeURIComponent(match[1]!) };
  } catch {
    return { kind: "all" };
  }
}
export function selectedPinFromRoute(routePath?: string): string | undefined {
  const query = routePath?.split("?")[1]?.split("#")[0] ?? "";
  const id = new URLSearchParams(query).get("pin")?.trim();
  return id || undefined;
}

/** Strip the host base without dropping `?pin=` or unrelated query parameters. */
function relativeRoute(host: Pick<ConsolePluginContext, "basePath" | "routePath">): string {
  const route = host.routePath || "/";
  const base = host.basePath === "/" ? "" : (host.basePath?.replace(/\/+$/, "") ?? "");
  const [pathAndQuery, hash] = route.split("#");
  const value = pathAndQuery || "/";
  const question = value.indexOf("?");
  const path = question < 0 ? value : value.slice(0, question);
  const suffix = question < 0 ? "" : value.slice(question);
  const relative = base && (path === base || path.startsWith(`${base}/`)) ? path.slice(base.length) || "/" : path;
  return `${relative.startsWith("/") ? relative : `/${relative}`}${suffix}${hash ? `#${hash}` : ""}`;
}

export function hostHref(basePath: string | undefined, path: string): string {
  const base = basePath === "/" ? "" : (basePath?.replace(/\/+$/, "") ?? "");
  if (base && (path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}?`))) return path;
  return `${base}${path === "/" ? "" : path}` || "/";
}

/** Host navigation remains authoritative; replacement does not create a dead detail history entry. */
export function useInkeepRoute(host: ConsolePluginContext) {
  const routePath = relativeRoute(host);
  const { navigate: hostNavigate, basePath } = host;
  const navigate = useCallback(
    (boardId: string | undefined, pinId?: string, replace = false) => {
      const href = hostHref(basePath, pinRoute(boardId, pinId));
      if (replace) {
        window.history.replaceState(window.history.state, "", href);
        window.dispatchEvent(new Event("popstate"));
      } else hostNavigate(href);
    },
    [hostNavigate, basePath],
  );
  return useMemo(() => ({ routePath, navigate }), [routePath, navigate]);
}

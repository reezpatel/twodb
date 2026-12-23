import { useCallback, useMemo } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export const DEFAULT_BASE_PATH = "/layer";

export function normalizeBasePath(path: string | undefined): string {
  const value = path?.trim() || DEFAULT_BASE_PATH;
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
}

export interface HostRoute {
  /** path relative to the plugin base, always starting with "/" */
  path: string;
  /** query string of the current URL ("" or starting with "?") */
  search: string;
}

/** Plugin-relative path + query string. The host passes `routePath`; the query string comes from `window.location`. */
export function parseRoute(context: Pick<ConsolePluginContext, "basePath" | "routePath">, locationSearch = ""): HostRoute {
  const base = normalizeBasePath(context.basePath);
  let path = context.routePath?.trim() || "/";
  if (!path.startsWith("/")) path = `/${path}`;
  const cut = path.indexOf("?"); // defensive: a host may hand out "path?query"
  if (cut >= 0) path = path.slice(0, cut);
  if (path === base) path = "/";
  else if (path.startsWith(`${base}/`)) path = path.slice(base.length);
  if (path.length > 1) path = path.replace(/\/+$/, "") || "/";
  const search = locationSearch.startsWith("?") ? locationSearch : locationSearch ? `?${locationSearch}` : "";
  return { path, search };
}

/** Absolute href for a plugin-relative path, always under the plugin base. */
export function buildHref(basePath: string | undefined, to: string): string {
  const base = normalizeBasePath(basePath);
  const target = new URL(to, "https://plugin.local");
  const clean = target.pathname.replace(/\/+$/, "") || "/";
  const suffix = clean === base ? "" : clean.startsWith(`${base}/`) ? clean.slice(base.length) : clean;
  return `${base}${suffix === "/" ? "" : suffix || "/"}${target.search}${target.hash}`;
}

export interface HostNavigate {
  (to: string): void;
}

/**
 * `navigate(\`/${id}\`)` ↔ `host.navigate(\`${basePath}${to}\`)`. The layer shell routes are
 * `/` (welcome) and `/b/<id>` (a board).
 */
export function createNavigate(host: Pick<ConsolePluginContext, "basePath" | "navigate">): HostNavigate {
  return (to) => {
    host.navigate(buildHref(host.basePath, to));
  };
}

export interface HostRouter extends HostRoute {
  navigate: HostNavigate;
}

/** Minimal host router: react-router's job in the standalone app, owned by the console shell here. */
export function useHostRoute(host: ConsolePluginContext, search: string): HostRouter {
  const { path } = useMemo(() => parseRoute(host, search), [host.basePath, host.routePath, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const navigate = useCallback(createNavigate(host), [host]); // eslint-disable-line react-hooks/exhaustive-deps
  return { path, search, navigate };
}


import { useCallback, useMemo } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export const DEFAULT_BASE_PATH = "/keypad";

export function normalizeBasePath(path: string | undefined): string {
  const value = path?.trim() || DEFAULT_BASE_PATH;
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
}

/** Accepts a plugin-relative path or an already-prefixed host path. */
export function joinBasePath(basePath: string, path: string): string {
  const normalizedBase = normalizeBasePath(basePath);
  const value = path.startsWith("/") ? path : `/${path}`;
  if (value === normalizedBase || value.startsWith(`${normalizedBase}/`)) return value;
  return `${normalizedBase === "/" ? "" : normalizedBase}${value}` || "/";
}

export interface HostRoute {
  /** path relative to the plugin base, always starting with "/" */
  path: string;
  /** query string of the current URL ("" or starting with "?") */
  search: string;
}

export type SearchUpdate = Record<string, string | null | undefined>;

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

/** Merge an update into a query string: `null` deletes, `undefined` is ignored, other values are set. */
export function buildSearch(current: string, update: SearchUpdate | undefined): string {
  const params = new URLSearchParams(current.startsWith("?") ? current.slice(1) : current);
  for (const [key, value] of Object.entries(update ?? {})) {
    if (value === null || value === undefined) params.delete(key);
    else params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export type HostSearch = Record<string, string | null>;

/** Absolute href for a plugin-relative (or already prefixed) path + query string, always under the plugin base.
 *  `search` (when given) is the query string to use; the one embedded in `to` is only a fallback. */
export function buildHref(basePath: string | undefined, to: string, search = ""): string {
  const base = normalizeBasePath(basePath);
  const target = new URL(to, "https://plugin.local");
  const clean = target.pathname.replace(/\/+$/, "") || "/";
  const suffix = clean === base ? "" : clean.startsWith(`${base}/`) ? clean.slice(base.length) : clean;
  const query = search && search !== "?" ? (search.startsWith("?") ? search : `?${search}`) : target.search;
  return `${base}${suffix === "/" ? "" : suffix || "/"}${query}${target.hash}`;
}

export interface HostNavigateOptions {
  /** merge into the resulting query string (null deletes) */
  search?: HostSearch;
}

export interface HostNavigate {
  (to: string, opts?: HostNavigateOptions): void;
}

/**
 * `navigate(\`/${id}\`)` ↔ `host.navigate(\`${basePath}${to}\`)`. The query string is only kept when the caller
 * stays on the same path and passes a `search` update (\`navigate(path, { search: { peek: id } })\`), mirroring
 * react-router's `setParams`; a plain `navigate(to)` drops it, and a `to` with its own query replaces it.
 */
export function createNavigate(host: Pick<ConsolePluginContext, "basePath" | "navigate">, currentSearch: string): HostNavigate {
  return (to, opts = {}) => {
    const target = new URL(to, "https://plugin.local");
    // `to` with its own query string replaces the current one; the current one is only kept for explicit search updates
    const merged = buildSearch(target.search || (opts.search ? currentSearch : ""), opts.search);
    host.navigate(buildHref(host.basePath, `${target.pathname}${target.hash}`, merged));
  };
}

export interface HostRouter extends HostRoute {
  /** current query params (derived from `search`) */
  params: URLSearchParams;
  /** `?peek=<id>` — the row peek, open anywhere in the app */
  peekId: string | null;
  navigate: HostNavigate;
}

export interface RouteInfo {
  /** "all" | "trash" (→ the active Space) · "space" (`/space/:spaceId/all|trash`) · "record" (`/<id>`) · "index" */
  name: "index" | "all" | "trash" | "space" | "record";
  id?: string;
  /** `space` routes: the Space named in the path */
  spaceId?: string;
  /** `space` routes: "all" | "trash" */
  section?: "all" | "trash";
}

const SPACE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Route table (Space is a top-level entity, so Space-scoped pages name it in the path):
 *   /space/:spaceId/all · /space/:spaceId/trash   → a Space's "All docs" / trash
 *   /all · /trash                                 → the active Space's (kept for old links)
 *   /<id>                                         → a record (its Space is intrinsic)
 * anything else (incl. unknown) → the index (→ the active Space's "All docs").
 */
export function parseDrawRoute(path: string): RouteInfo {
  const segments = path
    .split("/")
    .filter(Boolean)
    .map((s) => decodeURIComponent(s));
  if (segments.length === 0) return { name: "index" };
  if (segments.length === 1) {
    if (segments[0] === "all") return { name: "all" };
    if (segments[0] === "trash") return { name: "trash" };
    return { name: "record", id: segments[0] };
  }
  if (segments.length === 3 && segments[0] === "space" && SPACE_ID_RE.test(segments[1]!) && (segments[2] === "all" || segments[2] === "trash"))
    return { name: "space", spaceId: segments[1]!, section: segments[2] as "all" | "trash" };
  return { name: "index" };
}

/** Path of a Space-scoped page: `/space/<id>/all` · `/space/<id>/trash`. */
export function spacePath(spaceId: string, section: "all" | "trash" = "all"): string {
  return `/space/${encodeURIComponent(spaceId)}/${section}`;
}

/**
 * Tiny host router (no react-router). The console shell owns the URL and history: it calls `update(context)` on
 * every route/Space change; the query string is read from `window.location` by the mount and passed alongside.
 */
export function useHostRoute(host: ConsolePluginContext, search: string): HostRouter {
  const route = useMemo(() => parseRoute(host, search), [host.basePath, host.routePath, search]);
  const params = useMemo(() => new URLSearchParams(route.search.slice(1)), [route.search]);
  const navigate = useMemo(() => createNavigate(host, route.search), [host, route.search]);
  return { ...route, params, peekId: params.get("peek"), navigate };
}

/** `useSearchParams` replacement: current params + `setParams(updater | record)` which keeps the path. */
export type SearchUpdater = HostSearch | URLSearchParams | ((p: URLSearchParams) => HostSearch | URLSearchParams);

export function useHostSearchParams(host: ConsolePluginContext, search: string): [URLSearchParams, (update: SearchUpdater) => void] {
  const navigate = createNavigate(host, search);
  const params = useMemo(() => new URLSearchParams(search.startsWith("?") ? search.slice(1) : search), [search]);
  const path = parseRoute(host, search).path;
  const setParams = useCallback(
    (update: SearchUpdater) => {
      const next = typeof update === "function" ? update(new URLSearchParams(params)) : update;
      const record: HostSearch = next instanceof URLSearchParams ? Object.fromEntries(next) : next;
      navigate(path, { search: record });
    },
    [navigate, params, path],
  );
  return [params, setParams];
}

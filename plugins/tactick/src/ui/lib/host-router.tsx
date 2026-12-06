import { useMemo } from "react";
import { Router, type Navigator, type Location } from "react-router";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

/**
 * A react-router `<Router>` (low-level) shim over the console's host routing. The app's declarative
 * `<Routes>`/`<Route>`/`<Outlet>`/`<Link>`/`<NavLink>`/`<Navigate>` tree is unchanged; only the history
 * provider is swapped: the console owns the real URL and history, and hands the plugin its relative
 * `routePath` (pathname only). Navigation goes through `host.navigate`, which pushes the console URL and
 * calls `update(context)` — which re-renders this router with a new `context` object. The query string is
 * read from `window.location` (already updated by the console's `pushState` before the re-render).
 */

export const DEFAULT_BASE_PATH = "/tactick";

export function normalizeBasePath(path: string | undefined): string {
  const value = path?.trim() || DEFAULT_BASE_PATH;
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
}

/** Prefix a plugin-relative path with the plugin base (for the host URL / hrefs). */
export function joinBasePath(basePath: string, path: string): string {
  const base = normalizeBasePath(basePath);
  const value = path.startsWith("/") ? path : `/${path}`;
  if (value === base || value.startsWith(`${base}/`)) return value;
  return `${base === "/" ? "" : base}${value}` || "/";
}

function relativePath(basePath: string | undefined, routePath: string | undefined): string {
  const base = normalizeBasePath(basePath);
  let path = routePath?.trim() || "/";
  if (!path.startsWith("/")) path = `/${path}`;
  const cut = path.indexOf("?");
  if (cut >= 0) path = path.slice(0, cut);
  if (path === base) path = "/";
  else if (path.startsWith(`${base}/`)) path = path.slice(base.length);
  if (path.length > 1) path = path.replace(/\/+$/, "") || "/";
  return path;
}

function toTarget(to: string | Partial<Location>): string {
  if (typeof to === "string") return to;
  return `${to.pathname ?? "/"}${to.search ? `?${to.search}` : ""}${to.hash ?? ""}`;
}

/** React microfrontend host router. The console shell owns the URL and history. */
export function HostRouter({ context, children }: { context: ConsolePluginContext; children: React.ReactNode }) {
  const base = normalizeBasePath(context.basePath);

  // The console calls `update(context)` (with a fresh object) on every route/Space change, including query-only
  // navigations, so `context` is the re-render signal. `pathname` comes from it; `search`/`hash` come from the
  // already-updated `window.location`.
  const location: Location = useMemo(
    () => ({
      pathname: relativePath(context.basePath, context.routePath),
      search: window.location.search,
      hash: window.location.hash,
      state: null,
      key: `${context.routePath ?? ""}${window.location.search}${window.location.hash}`,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [context],
  );

  const navigator: Navigator = useMemo(
    () => ({
      createHref: (to) => joinBasePath(base, toTarget(to)),
      push: (to) => context.navigate(joinBasePath(base, toTarget(to))),
      replace: (to) => context.navigate(joinBasePath(base, toTarget(to))),
      go: (delta) => window.history.go(delta),
      encodeLocation: undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, context.navigate],
  );

  return (
    <Router location={location} navigator={navigator} navigationType={0 as any}>
      {children}
    </Router>
  );
}


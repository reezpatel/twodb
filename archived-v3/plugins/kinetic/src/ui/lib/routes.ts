/** Kinetic's URL scheme. The console owns the URL; the plugin sees `routePath` and navigates with `context.navigate`.
 *
 *   /                          home (workflow list)
 *   /w/:id                     editor
 *   /w/:id/executions          execution history
 *   /w/:id/executions/:execId  one execution
 */

export const DEFAULT_BASE_PATH = "/kinetic";

export function normalizeBasePath(path: string | undefined): string {
  const value = path?.trim() || DEFAULT_BASE_PATH;
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
}

/** Plugin-relative path from the host's routePath (which may or may not include the base). */
export function relativePath(basePath: string | undefined, routePath: string | undefined): string {
  const base = normalizeBasePath(basePath);
  let path = routePath?.trim() || "/";
  if (!path.startsWith("/")) path = `/${path}`;
  const cut = path.search(/[?#]/);
  if (cut >= 0) path = path.slice(0, cut);
  if (path === base) path = "/";
  else if (path.startsWith(`${base}/`)) path = path.slice(base.length);
  if (path.length > 1) path = path.replace(/\/+$/, "") || "/";
  return path;
}

/** Absolute host href for a plugin-relative path. */
export function hostHref(basePath: string | undefined, to: string): string {
  const base = normalizeBasePath(basePath);
  const clean = to.startsWith("/") ? to : `/${to}`;
  if (clean === base || clean.startsWith(`${base}/`)) return clean;
  return `${base === "/" ? "" : base}${clean === "/" ? "" : clean}` || "/";
}

export type Route =
  | { name: "home" }
  | { name: "workflow"; workflowId: string; tab: "editor" | "executions"; executionId: string | null };

export function matchRoute(path: string): Route {
  const seg = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (seg[0] === "w" && seg[1]) {
    if (seg[2] === "executions") return { name: "workflow", workflowId: seg[1], tab: "executions", executionId: seg[3] ?? null };
    return { name: "workflow", workflowId: seg[1], tab: "editor", executionId: null };
  }
  return { name: "home" };
}

export const paths = {
  home: () => "/",
  editor: (workflowId: string) => `/w/${encodeURIComponent(workflowId)}`,
  executions: (workflowId: string) => `/w/${encodeURIComponent(workflowId)}/executions`,
  execution: (workflowId: string, executionId: string) => `/w/${encodeURIComponent(workflowId)}/executions/${encodeURIComponent(executionId)}`,
};

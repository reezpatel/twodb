/** Tiny host-route matcher + path helpers (the console owns the URL; decode only sees `routePath`). */

export const DEFAULT_BASE_PATH = "/decode";

export function normalizeBasePath(path: string | undefined): string {
  const value = path?.trim() || DEFAULT_BASE_PATH;
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
}

/** Plugin-relative path ("/", "/s/abc") from the host's routePath (which may or may not include the base). */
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
  | { name: "session"; sessionId: string }
  | { name: "agent"; agentId: string }
  | { name: "skill"; skillId: string }
  | { name: "mcp"; mcpId: string }
  | { name: "unknown" };

export function matchRoute(path: string): Route {
  if (path === "/" || path === "") return { name: "home" };
  const seg = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (seg.length === 2) {
    const [kind, id] = seg as [string, string];
    if (kind === "s" && /^[a-z0-9]+$/i.test(id)) return { name: "session", sessionId: id };
    if (kind === "agents") return { name: "agent", agentId: id };
    if (kind === "skills") return { name: "skill", skillId: id };
    if (kind === "mcp") return { name: "mcp", mcpId: id };
  }
  return { name: "unknown" };
}

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

/**
 * A minimal react-router-compatible shim over the console's host routing.
 *
 * The standalone app used `<BrowserRouter>` with routes under `/s/:spaceId/<section>`; the console owns the real URL
 * (`/fincal/s/<spaceId>/<section>`) and hands the plugin its relative `routePath`. This shim implements the handful of
 * hooks/components the pages use — `useParams`, `useNavigate`, `useSearchParams`, `useLocation`, `<Link>` — so the page
 * code is unchanged. Navigation goes through `host.navigate`, which pushes the console URL and calls `update(context)`.
 */

export interface RouterState {
  /** Path relative to the plugin base, always starting with "/". */
  pathname: string;
  /** Query string, "" or starting with "?". */
  search: string;
  /** The plugin's absolute base route in the console (`/fincal`), so `<Link>` hrefs stay under it. */
  basePath: string;
}

const Ctx = createContext<RouterState | null>(null);

export function HostRouter({ state, children }: { state: RouterState; children: ReactNode }) {
  const value = useMemo(() => state, [state.pathname, state.search, state.basePath]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRouter(): RouterState {
  const v = useContext(Ctx);
  if (!v) throw new Error("router hooks outside HostRouter");
  return v;
}

export const basePathOf = (context: Pick<ConsolePluginContext, "basePath">) => (context.basePath?.trim() || "/fincal").replace(/\/+$/, "") || "/fincal";

/** `navigate(to)` → `host.navigate(basePath + to)`. Only plugin-relative paths are accepted. */
export function bindNavigate(host: Pick<ConsolePluginContext, "basePath" | "navigate">) {
  return (to: string) => {
    const base = basePathOf(host);
    const target = new URL(to, "https://plugin.local");
    host.navigate(`${base}${target.pathname === "/" ? "/" : target.pathname}${target.search}${target.hash}`);
  };
}

const SEGMENT = "([^/]+)";
/**
 * Route pattern → params, e.g. `/s/:spaceId/transactions` → `{ spaceId }`. A trailing `*` matches the rest of the
 * path (ignored); the query string is ignored.
 */
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const names: string[] = [];
  const parts = pattern.split("/").filter(Boolean);
  const trailing = parts[parts.length - 1] === "*";
  const body = trailing ? parts.slice(0, -1) : parts;
  const re = new RegExp(
    `^/${body.map((p) => (p.startsWith(":") ? (names.push(p.slice(1)), SEGMENT) : p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("/")}${trailing ? "(?:/.*)?" : ""}/?$`,
  );
  const m = re.exec(pathname.split("?")[0]);
  if (!m) return null;
  return Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
}

export function useParams<T extends Record<string, string | undefined> = Record<string, string>>(): T {
  const { pathname } = useRouter();
  // The app's routes: `/s/:spaceId/<section…>` and `/s/:spaceId/calculators/:calcId`.
  const space = matchPath("/s/:spaceId/*", pathname);
  const calc = matchPath("/s/:spaceId/calculators/:calcId", pathname);
  return { spaceId: space?.spaceId, calcId: calc?.calcId } as unknown as T;
}

export function useLocation() {
  const { pathname, search } = useRouter();
  return useMemo(() => ({ pathname, search, hash: "", state: null, key: pathname + search }), [pathname, search]);
}

/** The app shell renders its children directly; `Outlet` is only kept so imports stay valid. */
export function Outlet(): null {
  return null;
}

export function useNavigate() {
  return useContext(NavigateCtx);
}

const NavigateCtx = createContext<(to: string) => void>(() => undefined);

export function NavigateProvider({ navigate, children }: { navigate: (to: string) => void; children: ReactNode }) {
  return <NavigateCtx.Provider value={navigate}>{children}</NavigateCtx.Provider>;
}

export function useSearchParams(): [URLSearchParams, (next: Record<string, string | null>) => void] {
  const { search, pathname } = useRouter();
  const nav = useNavigate();
  const params = useMemo(() => new URLSearchParams(search.startsWith("?") ? search.slice(1) : search), [search]);
  const set = (next: Record<string, string | null>) => {
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) v === null || v === undefined || v === "" ? merged.delete(k) : merged.set(k, v);
    const q = merged.toString();
    nav(`${pathname}${q ? `?${q}` : ""}`);
  };
  return [params, set];
}

/** `<Link to>` — a plain anchor under the plugin's base route; the click goes through the host router instead of a full reload. */
export function Link({
  to,
  children,
  className,
  ...rest
}: { to: string; children?: ReactNode; className?: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const nav = useNavigate();
  const { basePath } = useRouter();
  const target = new URL(to, "https://plugin.local");
  const href = `${basePath.replace(/\/+$/, "")}${target.pathname === "/" ? "/" : target.pathname}${target.search}${target.hash}`;
  return (
    <a
      href={href}
      className={className}
      onClick={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        nav(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

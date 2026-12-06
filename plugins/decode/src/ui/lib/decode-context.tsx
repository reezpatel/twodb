import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { hostHref, matchRoute, relativePath, type Route } from "./routes.js";

export interface DecodeState {
  context: ConsolePluginContext;
  call: ConsolePluginContext["call"];
  spaceIds: string[];
  /** Plugin-relative path, always starting with "/". */
  routePath: string;
  route: Route;
  /** Navigate to a plugin-relative path (`/s/<id>`). */
  navigate: (path: string, opts?: { replace?: boolean }) => void;
}

const DecodeContext = createContext<DecodeState | null>(null);

export function DecodeProvider({ context, children }: { context: ConsolePluginContext; children: ReactNode }) {
  const routePath = relativePath(context.basePath, context.routePath);
  const spaceKey = context.spaceIds.join(",");
  const value = useMemo<DecodeState>(
    () => ({
      context,
      call: context.call,
      spaceIds: context.spaceIds,
      routePath,
      route: matchRoute(routePath),
      navigate: (path) => context.navigate(hostHref(context.basePath, path)),
    }),
    // context identity changes on every host update; the fields below are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [context.call, context.navigate, context.basePath, context.workspaceId, spaceKey, routePath],
  );
  return <DecodeContext.Provider value={value}>{children}</DecodeContext.Provider>;
}

export function useDecode(): DecodeState {
  const v = useContext(DecodeContext);
  if (!v) throw new Error("useDecode must be used inside <DecodeProvider>");
  return v;
}

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createClient, type LayerClient } from "./layer-client";
import type { Space } from "./layer-client";
import type { HostRouter } from "./host-router";

/** Everything the ported webapp views need: the host context, the RPC client, the host router, Spaces. */
export interface LayerState {
  host: ConsolePluginContext;
  api: LayerClient;
  router: HostRouter;
  spaces: Space[];
  spaceIds: readonly string[];
}

export const LayerContext = createContext<LayerState | null>(null);

export function LayerProvider({ host, router, spaces, children }: { host: ConsolePluginContext; router: HostRouter; spaces: Space[]; children: ReactNode }) {
  const value = useMemo<LayerState>(
    () => ({ host, api: createClient(host), router, spaces, spaceIds: host.spaceIds }),
    [host, router, spaces], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return <LayerContext.Provider value={value}>{children}</LayerContext.Provider>;
}

export function useLayer(): LayerState {
  const value = useContext(LayerContext);
  if (!value) throw new Error("useLayer must be used inside <LayerProvider>");
  return value;
}


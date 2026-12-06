import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createToolkitClient, type ToolkitClient } from "./toolkit-client.js";

export interface ToolkitHostContext {
  context: ConsolePluginContext;
  client: ToolkitClient;
  /** Navigate inside the plugin's base route. */
  navigate(path: string): void;
  /** Space ids the host shell currently has selected (empty = all spaces). */
  spaceIds: string[];
}

const Ctx = createContext<ToolkitHostContext | null>(null);

export function ToolkitProvider({ host, children }: { host: ConsolePluginContext; children: ReactNode }) {
  const value = useMemo<ToolkitHostContext>(
    () => ({
      context: host,
      client: createToolkitClient(host),
      navigate: (path) => host.navigate(path),
      spaceIds: host.spaceIds,
    }),
    [host],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useToolkit(): ToolkitHostContext {
  const v = useContext(Ctx);
  if (!v) throw new Error("useToolkit outside ToolkitProvider");
  return v;
}

export function useToolkitClient(): ToolkitClient {
  return useToolkit().client;
}


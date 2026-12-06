import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createDispatchClient, type DispatchClient } from "./dispatch-client.js";
import { useRunners } from "../routes/runners/hooks/useRunners.js";
import { useJobs } from "../routes/jobs/hooks/useJobs.js";

interface DispatchState {
  host: ConsolePluginContext;
  client: DispatchClient;
  runners: ReturnType<typeof useRunners>;
  jobs: ReturnType<typeof useJobs>;
  basePath: string;
  navigate: (path: string) => void;
}

const DispatchContext = createContext<DispatchState | null>(null);

export function DispatchProvider({ host, children }: { host: ConsolePluginContext; children: ReactNode }) {
  const client = useMemo(() => createDispatchClient(host), [host]);
  const runners = useRunners(client);
  const jobs = useJobs(client);
  const basePath = normalizeBasePath(host.basePath);
  const navigate = useMemo(() => (path: string) => host.navigate(joinBasePath(basePath, path)), [host, basePath]);

  return <DispatchContext.Provider value={{ host, client, runners, jobs, basePath, navigate }}>{children}</DispatchContext.Provider>;
}

export function useSharedDispatch(): DispatchState {
  const context = useContext(DispatchContext);
  if (!context) throw new Error("useSharedDispatch must be used inside <DispatchProvider>");
  return context;
}

export function useDispatchClient(): DispatchClient {
  return useSharedDispatch().client;
}

export function normalizeBasePath(path: string | undefined): string {
  const value = path?.trim() || "/dispatch";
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

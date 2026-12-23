import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { bindApi } from "./api";

/**
 * The console host, as seen by the Fincal UI: the plugin context (RPC `call`, navigation, Space scope) plus the
 * workspace's Space registry. Spaces are a console entity — the plugin reads/creates them through the console's
 * own session-authenticated `/api/spaces` (same origin as the console page), exactly like the console's Spaces page.
 */
export interface FincalHost {
  context: ConsolePluginContext;
  /** Every Space of the workspace (the actor may act in all of them; the console footer narrows the RPC scope). */
  listSpaces(): Promise<{ id: string; name: string }[]>;
  createSpace(name: string): Promise<{ id: string; name: string }>;
}

const Ctx = createContext<FincalHost | null>(null);

export function FincalHostProvider({ context, children }: { context: ConsolePluginContext; children: ReactNode }) {
  const host = useMemo<FincalHost>(
    () => ({
      context,
      listSpaces: async () => {
        const r = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(context.workspaceId)}`, { credentials: "include" });
        if (!r.ok) throw new Error(`Could not load spaces (${r.status})`);
        const j = await r.json();
        return (j.spaces ?? []).map((s: { id: string; name: string }) => ({ id: s.id, name: s.name }));
      },
      createSpace: async (name: string) => {
        const r = await fetch("/api/spaces", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId: context.workspaceId, name }),
        });
        if (!r.ok) throw new Error(`Could not create space (${r.status})`);
        const j = await r.json();
        const space = j.space ?? j;
        return { id: space.id, name: space.name };
      },
    }),
    [context],
  );
  return <Ctx.Provider value={host}>{children}</Ctx.Provider>;
}

export function useFincalHost(): FincalHost {
  const v = useContext(Ctx);
  if (!v) throw new Error("useFincalHost outside FincalHostProvider");
  return v;
}

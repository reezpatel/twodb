import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

/**
 * The console host, as seen by the Tactick UI: the plugin context (RPC `call`, navigation, Space scope) plus the
 * console's session-authenticated `/api/spaces` and `/api/members` (same origin as the console page). Identity is
 * console-owned — the plugin never renders its own sign-in.
 */
export interface TactickHost {
  context: ConsolePluginContext;
  listSpaces(): Promise<{ id: string; name: string }[]>;
  listMembers(): Promise<{ members: { id: string; name: string; email: string; image: string | null; role: string }[]; me: string | null }>;
}

const Ctx = createContext<TactickHost | null>(null);

export function TactickHostProvider({ context, children }: { context: ConsolePluginContext; children: ReactNode }) {
  const host = useMemo<TactickHost>(
    () => ({
      context,
      listSpaces: async () => {
        const r = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(context.workspaceId)}`, { credentials: "include" });
        if (!r.ok) throw new Error(`Could not load spaces (${r.status})`);
        const j = await r.json();
        return (j.spaces ?? []).map((s: { id: string; name: string }) => ({ id: s.id, name: s.name }));
      },
      listMembers: async () => {
        const r = await fetch(`/api/members?workspaceId=${encodeURIComponent(context.workspaceId)}`, { credentials: "include" });
        if (!r.ok) throw new Error(`Could not load members (${r.status})`);
        const j = await r.json();
        return { members: j.members ?? [], me: j.me ?? null };
      },
    }),
    [context],
  );
  return <Ctx.Provider value={host}>{children}</Ctx.Provider>;
}

export function useTactickHost(): TactickHost {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTactickHost outside TactickHostProvider");
  return v;
}

import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export interface Message {
  id: string;
  role: string;
  content: string;
  meta: Record<string, unknown> | null;
  createdAt: string;
}
export interface ZiaSession {
  id: string;
  spaceId: string;
  title: string;
  model: string;
  running: boolean;
  compacting: boolean;
  queue: Array<{ id?: string; message?: string }>;
  messages: Message[];
  /** Set when Zia cannot start yet (no runner/model in Settings). */
  setupRequired?: string;
}
export interface ZiaSettings {
  id: string;
  instruction: string;
  model: string | null;
  runner: string | null;
  directory: string | null;
}
export interface ModelOption {
  id: string;
  name: string;
  provider: string;
}
export interface RunnerOption {
  id: string;
  name: string;
  status: string;
}

/** All calls go through the console host (`context.call`) — never fetch/cookies. */
export interface SpaceInfo {
  id: string;
  name: string;
}

/** Spaces of the workspace the user has selected in the console (an empty selection = all of them). Others stay hidden. */
export async function listVisibleSpaces(context: ConsolePluginContext): Promise<SpaceInfo[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(context.workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new Error("Unable to load Spaces");
  const all = ((await response.json()) as { spaces?: SpaceInfo[] }).spaces ?? [];
  return context.spaceIds.length ? all.filter((space) => context.spaceIds.includes(space.id)) : all;
}

/** One client per Zia: every chat call is bound to a space. */
export function createClient(context: ConsolePluginContext, spaceId: string) {
  const scope = { spaceId };
  return {
    spaceId,
    open: () => context.call<ZiaSession>("zia.get", scope),
    send: (message: string) => context.call("zia.send", { ...scope, message }),
    stop: () => context.call("zia.stop", scope),
    openSettings: () => context.navigate("/settings"),
    settings: () => context.call<ZiaSettings>("settings.get", {}),
    saveSettings: (patch: Partial<Pick<ZiaSettings, "instruction" | "model" | "runner" | "directory">>) => context.call<ZiaSettings>("settings.set", patch),
    options: () => context.call<{ models: ModelOption[]; runners: RunnerOption[]; errors?: { models: string | null; runners: string | null } }>("options.get", {}),
  };
}
export type Client = ReturnType<typeof createClient>;

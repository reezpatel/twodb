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
export function createClient(context: ConsolePluginContext) {
  const spaceId = context.spaceIds[0];
  const scope = spaceId ? { spaceId } : {};
  return {
    spaceId,
    open: () => context.call<ZiaSession>("zia.get", scope),
    send: (message: string) => context.call("zia.send", { ...scope, message }),
    stop: () => context.call("zia.stop", scope),
    settings: () => context.call<ZiaSettings>("settings.get", {}),
    saveSettings: (patch: Partial<Pick<ZiaSettings, "instruction" | "model" | "runner" | "directory">>) => context.call<ZiaSettings>("settings.set", patch),
    options: () => context.call<{ models: ModelOption[]; runners: RunnerOption[] }>("options.get", {}),
  };
}
export type Client = ReturnType<typeof createClient>;

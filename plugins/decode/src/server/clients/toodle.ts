import type { Bridge } from "./host.js";

/** Toodle client over `bridge.invoke` (delegation decode → toodle, `runtime.*` methods; see plugins/toodle/src/server/runtime.ts). */
export interface ToodleMessage {
  id: string;
  channelId: string;
  text: string;
}

export interface MessageContent {
  text?: string;
  blocks?: unknown[] | null;
}

export function createToodleClient(bridge: Bridge) {
  const call = <T>(method: string, payload: unknown) => bridge("toodle", method, payload) as Promise<T>;
  return {
    /** Register/update/disable the Toodle bot that represents a collaborator agent (idempotent per agent). */
    syncBot: (input: { agentId: string; name: string; description?: string | null; enabled: boolean; deleted?: boolean }) =>
      call<{ id: string | null; created: boolean; enabled: boolean }>("runtime.bots.sync", input),
    /** Post as the bot. Idempotent when `id` is given. */
    post: (input: { botId: string; channelId: string; id?: string; replyToId?: string | null } & MessageContent) =>
      call<ToodleMessage>("runtime.messages.post", input),
    edit: (input: { botId: string; id: string } & MessageContent) => call<ToodleMessage>("runtime.messages.edit", input),
    /** Rollback: hide every live message from `fromMessageId` onward. */
    hide: (input: { botId: string; channelId: string; fromMessageId: string }) => call<{ hidden: number }>("runtime.messages.hide", input),
    format: () => call<{ version: string; guide: string; schema: unknown }>("runtime.messages.format", {}),
  };
}

export type ToodleClient = ReturnType<typeof createToodleClient>;

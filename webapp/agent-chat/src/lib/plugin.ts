import { HostError, messageOf } from "@twodb/app-kit/lib";
import type { Answered, CommandInfo, ContextUse, Found, OpenPiece, PromptPartInput, Queued, Status } from "../api/worker.ts";
import type { ChatHost, ChatInfo } from "./host.ts";

/** A chat as a plugin with `agent-api` tells it. */
export interface PluginChat {
  id: string;
  title: string;
  status: Status;
  about: string | null;
  created: number;
  used: number;
  last: number;
  seen: number;
  queue: Queued[];
  context: ContextUse | null;
}
/** How the app calls its server, e.g. with `@twodb/session`. Errors need a `code`. */
export interface PluginCalls {
  call(method: string, params: object): Promise<unknown>;
  /** Over when the method is; fails with the code `offline` if the connection is lost. */
  stream(method: string, params: object, tell: (piece: never) => void, stop: AbortSignal): Promise<void>;
  openPage(address: string): void;
}

/** For the window. */
export const chatInfo = (c: PluginChat): ChatInfo => ({ ...c, until: null, options: [] });

/** The window knows only errors of this kind. */
async function told<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    throw typeof code === "string" && !(e instanceof HostError) ? new HostError(code, messageOf(e)) : e;
  }
}

/** The chat `id` of the plugin `plugin`, e.g. `fincal`. Keep the result, as the window wants the same object for the same chat. */
export function pluginChat(plugin: string, id: string, calls: PluginCalls): ChatHost {
  const call = (method: string, params: object) => told(calls.call(method, params));
  const m = (name: string) => `${plugin}.chat.${name}`;
  return {
    machine: false,
    open: (after, most, tell: (piece: OpenPiece) => void, stop) => told(calls.stream(m("open"), { id, after, most: most ?? null }, tell as (piece: never) => void, stop)),
    prompt: (message, parts: PromptPartInput[]) => call(m("prompt"), { id, message, parts }),
    answer: (question, answers: Answered[]) => call(m("answer"), { id, question, answers }),
    stop: () => call(m("stop"), { id }),
    sendNow: () => call(m("send_now"), { id }),
    changeQueue: (message, parts) => call(m("change_queue"), { id, message, parts }),
    // It never sleeps, and has nothing to choose.
    wake: async () => {},
    setOption: async () => {},
    seen: (n) => call(m("seen"), { id, n }),
    commands: () => call(m("commands"), {}) as Promise<CommandInfo[]>,
    find: (text) => call(m("find"), { text }) as Promise<Found>,
    openPage: calls.openPage,
  };
}

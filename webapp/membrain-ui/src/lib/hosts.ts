import type { ChatHost, ChatInfo } from "@twodb/agent-chat";
import { codeOf, HostError } from "@twodb/app-kit/lib";
import type { MessageInfo, NiriInfo, OpenPiece } from "../api/membrain.ts";
import type { Host } from "../host.ts";

/** The window of `agent-chat` knows a chat that is gone by this code. */
const told = <T>(work: Promise<T>): Promise<T> => work.catch((e) => Promise.reject(codeOf(e) === "membrain.not_found" ? new HostError("chat.missing", "This is not there any more.") : e));
const until = (stop: AbortSignal) => new Promise<void>((ok) => (stop.aborted ? ok() : stop.addEventListener("abort", () => ok(), { once: true })));

/** One turn of Nora, only to look at. Its stream ends with the turn, and it stays on the screen. */
export const turnHost = (host: Host, message: MessageInfo["id"] | null): Pick<ChatHost, "open" | "openPage"> => ({
  openPage: host.openPage,
  open: async (_after, _most, tell, stop) => {
    await told(host.stream("membrain.nora.steps", { message }, tell as (p: OpenPiece) => void, stop));
    await until(stop);
  },
});
/** The conversation with a Niri. */
export function niriHost(host: Host, niri: NiriInfo["id"]): ChatHost {
  return {
    machine: false,
    openPage: host.openPage,
    open: (after, most, tell, stop) => told(host.stream("membrain.niri.open", { niri, after, most: most ?? null }, tell as (p: OpenPiece) => void, stop)),
    prompt: (message, parts) => host.call("membrain.niri.clarify", { niri, message, parts }),
    answer: (question, answers) => host.call("membrain.niri.answer", { niri, question, answers }),
    stop: () => host.call("membrain.niri.stop", { niri }),
    sendNow: () => host.call("membrain.niri.send_now", { niri }),
    changeQueue: (message, parts) => host.call("membrain.niri.change_queue", { niri, message, parts }),
    seen: (n) => host.call("membrain.niri.seen", { niri, n }),
    commands: async () => (await host.call("membrain.settings.get", {})).prompts.map((p) => ({ name: p.name, description: p.description, hint: null, prompt: true })),
    // It never sleeps, and its settings are those it began with.
    wake: async () => {},
    setOption: async () => {},
  };
}
export const niriChat = (n: NiriInfo): ChatInfo => ({ id: n.id, title: n.name, status: n.status, about: n.about, until: null, last: n.last, seen: n.seen, queue: n.queue, options: [], context: null });

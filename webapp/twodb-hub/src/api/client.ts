import { ApiError, rpc } from "@twodb/session";
import type { Methods as Dispatch } from "./dispatch.ts";
import type { Methods as Kernel } from "./kernel.ts";
import type { Methods as TwoRouter } from "./tworouter.ts";

export type Methods = Kernel & TwoRouter & Dispatch;
/** Those that send their result piece by piece. */
type Streams = { [K in keyof Methods]: Methods[K] extends { piece: unknown } ? K : never }[keyof Methods];
export type Calls = Exclude<keyof Methods, Streams>;

/** The id of a `T`. `kernel.ts` is written by `twodb types` and needs this name. */
export type Id<T extends string> = string & { readonly __id?: T };
export type WorkspaceId = Id<"Workspace">;

export { ApiError, auth, codeOf, messageOf, risky } from "@twodb/session";

/** A method of the server. `workspace` is needed for all but `kernel.account` and `kernel.admin`. */
export function call<K extends Calls>(method: K, params: Methods[K]["params"], workspace?: WorkspaceId): Promise<Methods[K]["result"]> {
  return rpc(method, params, workspace && { workspace });
}

/** Reads a method piece by piece. Ending `signal` stops it at the server too. */
export async function* stream<K extends Streams>(method: K, params: Methods[K]["params"], workspace: WorkspaceId, signal: AbortSignal): AsyncGenerator<Methods[K]["piece"], void> {
  const lost = () => new ApiError("offline", "The connection was lost.");
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope: { workspace } });
  const reply = await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body, signal }).catch(() => Promise.reject(lost()));
  const failed = (m: any) => new ApiError(m.error.data?.code ?? "internal", m.error.message);
  if (!reply.headers.get("content-type")?.startsWith("text/event-stream")) {
    const m = await reply.json().catch(() => undefined);
    throw m?.error ? failed(m) : lost();
  }
  const reader = reply.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => Promise.reject(lost()));
      if (done) throw lost();
      const events = (text + value).split("\n\n");
      text = events.pop()!;
      for (const event of events) {
        if (!event.startsWith("data:")) continue; // only keeps the connection open
        const m = JSON.parse(event.slice(5));
        if (m.error) throw failed(m);
        if (m.method !== "kernel.piece") return;
        yield m.params.piece;
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

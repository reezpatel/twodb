import type { Methods as Kernel } from "./kernel.ts";
import type { Methods as TwoRouter } from "./tworouter.ts";

export type Methods = Kernel & TwoRouter;
/** Those that send their result piece by piece. */
type Streams = { [K in keyof Methods]: Methods[K] extends { piece: unknown } ? K : never }[keyof Methods];
export type Calls = Exclude<keyof Methods, Streams>;

/** The id of a `T`. `kernel.ts` is written by `twodb types` and needs this name. */
export type Id<T extends string> = string & { readonly __id?: T };
export type WorkspaceId = Id<"Workspace">;

export class ApiError extends Error {
  /** Never changes, e.g. `session.ended`. */
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
export const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : undefined);
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

async function send(path: string, body?: unknown): Promise<any> {
  let reply: Response;
  try {
    const post = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    reply = await fetch("/api/" + path, body === undefined ? {} : post);
  } catch {
    throw new ApiError("offline", "The server cannot be reached.");
  }
  try {
    return { ok: reply.ok, body: await reply.json() };
  } catch {
    throw new ApiError("offline", `The server answered with ${reply.status}.`);
  }
}

/** The steps of signing in, below `/api/auth`. */
export async function auth(step: string, body?: unknown): Promise<any> {
  const reply = await send("auth/" + step, body);
  if (reply.ok) return reply.body;
  throw new ApiError(reply.body.code ?? "internal", reply.body.message ?? "Something went wrong.");
}

/** Asks the user to confirm that it is them. Set by `ConfirmItIsYou`. */
let confirm: (() => Promise<void>) | undefined;
export const setConfirm = (f: typeof confirm) => void (confirm = f);

/** Does something risky, and again after asking if it was too long ago that the user signed in. */
export async function risky<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (codeOf(e) !== "session.confirm" || !confirm) throw e;
    await confirm();
    return work();
  }
}

/** A method of the server. `workspace` is needed for all but `kernel.account` and `kernel.admin`. */
export function call<K extends Calls>(method: K, params: Methods[K]["params"], workspace?: WorkspaceId): Promise<Methods[K]["result"]> {
  const request = { jsonrpc: "2.0", id: 1, method, params, scope: workspace && { workspace } };
  return risky(async () => {
    const { error, result } = (await send("rpc", request)).body;
    if (error) throw new ApiError(error.data?.code ?? "internal", error.message);
    return result;
  });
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

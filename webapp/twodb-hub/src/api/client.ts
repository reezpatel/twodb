import type { Methods } from "./kernel.ts";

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
export function call<K extends keyof Methods>(method: K, params: Methods[K]["params"], workspace?: WorkspaceId): Promise<Methods[K]["result"]> {
  const request = { jsonrpc: "2.0", id: 1, method, params, scope: workspace && { workspace } };
  return risky(async () => {
    const { error, result } = (await send("rpc", request)).body;
    if (error) throw new ApiError(error.data?.code ?? "internal", error.message);
    return result;
  });
}

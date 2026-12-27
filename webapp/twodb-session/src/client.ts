export class ApiError extends Error {
  /** Never changes, e.g. `session.ended`. */
  readonly code: string;
  /** More about it, such as where a mistake is. */
  readonly data?: unknown;
  constructor(code: string, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}
export const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : undefined);
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** `/api/<path>`, with the cookie of the browser session. */
export async function send(path: string, body?: unknown): Promise<any> {
  let reply: Response;
  try {
    const text = JSON.stringify(body);
    // While the page goes away, what was written still has to arrive. Browsers only do that up to 64 KB.
    const keepalive = document.visibilityState === "hidden" && !!text && new Blob([text]).size < 60_000;
    const post = { method: "POST", headers: { "content-type": "application/json" }, body: text, keepalive };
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
/** The question that is open. Others that need an answer meanwhile wait for the same one. */
let asking: Promise<void> | undefined;

/** Does something risky, and again after asking if it was too long ago that the user signed in. */
export async function risky<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (codeOf(e) !== "session.confirm" || !confirm) throw e;
    asking ??= confirm().finally(() => (asking = undefined));
    await asking;
    return work();
  }
}

/** A method of the server. */
export function rpc(method: string, params: unknown, scope?: { workspace: string; spaces?: string[] }): Promise<unknown> {
  return risky(async () => {
    const { error, result } = (await send("rpc", { jsonrpc: "2.0", id: 1, method, params, scope })).body;
    if (error) throw new ApiError(error.data?.code ?? "internal", error.message, error.data?.data);
    return result;
  });
}

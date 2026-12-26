import { HostError } from "../lib/host.ts";

interface Reply {
  result?: unknown;
  error?: { message: string; data?: { code?: string } };
  params?: { piece: unknown };
}
const offline = (why = "The server cannot be reached.") => new HostError("offline", why);

/** Cuts what arrives into the messages of the server. A message can come in several parts, and several can come at once. */
export function eventReader(tell: (message: string) => void) {
  let rest = "";
  return (text: string) => {
    const all = (rest + text).split("\n\n");
    rest = all.pop()!;
    for (const event of all) {
      const data = event.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, ""));
      if (data.length) tell(data.join("\n"));
    }
  };
}

/** A method of the server that streams, with the cookie of the browser session. */
export async function stream(method: string, params: unknown, scope: { workspace: string; spaces: string[] }, tell: (piece: unknown) => void, stop: AbortSignal, heard?: () => void): Promise<void> {
  const cancelled = () => new HostError("cancelled", "Stopped.");
  let over: { error?: HostError } | undefined;
  const read = eventReader((text) => {
    const m = JSON.parse(text) as Reply;
    if (m.params) tell(m.params.piece);
    else over = m.error ? { error: new HostError(m.error.data?.code ?? "internal", m.error.message) } : {};
  });
  // Browsers keep a page that was left, for the way back, together with its connections. They only have six for one server, so
  // after a few pages nothing would be left for the one that is seen. When it comes back, whoever listens connects again.
  const left = new AbortController();
  const leave = () => left.abort();
  globalThis.addEventListener?.("pagehide", leave);
  try {
    await listen();
  } finally {
    globalThis.removeEventListener?.("pagehide", leave);
  }
  if (over?.error) throw over.error;

  async function listen() {
    let reply: Response;
    try {
      reply = await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope }), signal: AbortSignal.any([stop, left.signal]), cache: "no-store" });
    } catch {
      throw stop.aborted ? cancelled() : offline();
    }
    if (!reply.headers.get("content-type")?.startsWith("text/event-stream")) {
      const m = (await reply.json().catch(() => ({}))) as Reply;
      throw m.error ? new HostError(m.error.data?.code ?? "internal", m.error.message) : offline(`The server answered with ${reply.status}.`);
    }
    const body = reply.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      while (!over) {
        const { done, value } = await body.read().catch(() => Promise.reject(stop.aborted ? cancelled() : offline("The connection was lost.")));
        if (done) throw stop.aborted ? cancelled() : offline("The connection was lost.");
        heard?.();
        read(value);
      }
    } finally {
      void body.cancel().catch(() => {});
    }
  }
}

// Written by `twodb types`. Do not edit.

/** The id of a `T`. Ids of different things cannot be mixed up. */
export type Id<T extends string> = string & { readonly __id?: T };

/** What a method takes and gives back. `piece` instead of `result` if it streams. */
type Shape = { params: unknown; result?: unknown; piece?: unknown; error: unknown };
type Calls<M> = { [K in keyof M]: M[K] extends { result: unknown } ? K : never }[keyof M] & string;
type Streams<M> = { [K in keyof M]: M[K] extends { piece: unknown } ? K : never }[keyof M] & string;
type Params<M, K extends keyof M> = M[K] extends Shape ? M[K]["params"] : never;
type Result<M, K extends keyof M> = M[K] extends { result: infer R } ? R : never;
type Errors<M, K extends keyof M> = M[K] extends Shape ? M[K]["error"] : never;
type Codes<M, K extends keyof M> = Errors<M, K> extends { code: infer C extends string } ? C : never;
type Piece<M, K extends keyof M> = M[K] extends { piece: infer P } ? P : never;

export class TwoDbError extends Error {
  /** Never changes, e.g. `example.title_empty`. */
  readonly code: string;
  readonly data: unknown;
  constructor(code: string, message: string, data?: unknown) {
    super(message);
    this.name = "TwoDbError";
    this.code = code;
    this.data = data;
  }
}

export interface Options {
  /** `https://twodb.example.com` */
  url: string;
  /** `tdb_..` */
  key: string;
  /** The selected spaces. */
  spaces?: Id<"Space">[];
  signal?: AbortSignal;
}

/**
 * For scripts. `M` is `Methods` of one or more plugins: `new Client<kernel.Methods & example.Methods>({ url, key })`.
 * It cannot be used in a web page, except the hub.
 */
export class Client<M> {
  readonly #o: Options;
  constructor(options: Options) {
    this.#o = options;
  }
  /** The same with other spaces. */
  in(...spaces: Id<"Space">[]): Client<M> {
    return new Client<M>({ ...this.#o, spaces });
  }

  /** For the errors a method has of its own: `if (client.failed("example.create", e, "example.title_too_long")) e.data.most`. */
  failed<K extends keyof M, C extends Codes<M, K>>(_method: K, e: unknown, code: C): e is TwoDbError & Extract<Errors<M, K>, { code: C }> {
    return e instanceof TwoDbError && e.code === code;
  }

  async call<K extends Calls<M>>(method: K, params: Params<M, K>): Promise<Result<M, K>> {
    const reply = await this.#send(method, params);
    if (reply.status === 204) return undefined as Result<M, K>;
    return read((await reply.json().catch(() => lost(reply))) as Reply) as Result<M, K>;
  }

  /** `for await (const piece of client.stream(..))`. Leaving the loop stops the method. */
  async *stream<K extends Streams<M>>(method: K, params: Params<M, K>): AsyncGenerator<Piece<M, K>, void> {
    const reply = await this.#send(method, params);
    if (!reply.headers.get("content-type")?.startsWith("text/event-stream")) {
      read((await reply.json().catch(() => lost(reply))) as Reply);
      return;
    }
    const reader = reply.body!.pipeThrough(new TextDecoderStream()).getReader();
    let text = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) throw new TwoDbError("connection.lost", "The connection was lost.");
        text += value;
        const events = text.split("\n\n");
        text = events.pop()!;
        for (const event of events) {
          if (!event.startsWith("data:")) continue; // only keeps the connection open
          const message = JSON.parse(event.slice(5)) as Reply;
          if (message.method !== "kernel.piece") return void read(message);
          yield message.params!.piece as Piece<M, K>;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }

  #send(method: string, params: unknown): Promise<Response> {
    const { url, key, spaces, signal } = this.#o;
    return fetch(new URL("/api/rpc", url), {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope: spaces && { spaces } }),
      signal: signal ?? null,
    });
  }
}

interface Reply {
  method?: string;
  params?: { piece: unknown };
  result?: unknown;
  error?: { message: string; data?: { code: string; data?: unknown } };
}
function read(reply: Reply): unknown {
  if (!reply.error) return reply.result;
  throw new TwoDbError(reply.error.data?.code ?? "internal", reply.error.message, reply.error.data?.data);
}
function lost(reply: Response): never {
  throw new TwoDbError("connection.lost", `The server answered with ${reply.status}.`);
}

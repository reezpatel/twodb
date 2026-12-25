import type { Methods } from "@twodb/agent-chat/api";
import { HostError } from "@twodb/app-kit/lib";
import type { Line } from "../host.ts";

type M = keyof Methods;
type Piece<K extends M> = Methods[K] extends { piece: infer P } ? P : never;
type Result<K extends M> = Methods[K] extends { result: infer R } ? R : never;
interface Open {
  done(result: unknown): void;
  fail(e: Error): void;
  piece?(p: unknown): void;
}
interface Message {
  id?: number;
  result?: unknown;
  error?: { message: string; data?: { code?: string; data?: unknown } };
  method?: string;
  params?: { id: number; piece: unknown };
}

/** An error with more to it, such as the sessions that keep a folder busy. */
export class WorkerProblem extends HostError {
  readonly data: unknown;
  constructor(code: string, message: string, data: unknown) {
    super(code, message);
    this.data = data;
  }
}
const lost = () => new HostError("offline", "The connection to the worker was lost.");

/** The methods of a worker over one connection. */
export class Wire {
  private ids = 0;
  private open = new Map<number, Open>();
  private readonly line: Line;
  closed = false;
  constructor(line: Line) {
    this.line = line;
    line.onMessage((t) => this.hear(t));
    line.onClose(() => {
      this.closed = true;
      const all = [...this.open.values()];
      this.open.clear();
      for (const o of all) o.fail(lost());
    });
  }
  call<K extends M>(method: K, params: Methods[K]["params"]): Promise<Result<K>> {
    return new Promise((done, fail) => this.ask(method, params, { done: done as (r: unknown) => void, fail }));
  }
  /** Over when the worker ends it. */
  stream<K extends M>(method: K, params: Methods[K]["params"], tell: (piece: Piece<K>) => void, stop: AbortSignal): Promise<void> {
    return new Promise((done, fail) => {
      const cancelled = () => new HostError("cancelled", "Stopped.");
      if (stop.aborted) return fail(cancelled());
      let id = 0;
      const abort = () => {
        if (!this.open.delete(id)) return;
        this.send({ jsonrpc: "2.0", method: "kernel.cancel", params: { id } });
        fail(cancelled());
      };
      const over = <A>(f: (a: A) => void) => (a: A) => {
        stop.removeEventListener("abort", abort);
        f(a);
      };
      stop.addEventListener("abort", abort, { once: true });
      id = this.ask(method, params, { done: over(() => done()), fail: over(fail), piece: tell as (p: unknown) => void });
    });
  }
  close() {
    this.line.close();
  }

  private ask(method: string, params: unknown, o: Open): number {
    const id = ++this.ids;
    if (this.closed) o.fail(lost());
    else {
      this.open.set(id, o);
      this.send({ jsonrpc: "2.0", id, method, params });
    }
    return id;
  }
  private send(m: object) {
    // If it is closing, `onClose` tells everybody.
    if (!this.closed) this.line.send(JSON.stringify(m));
  }
  private hear(text: string) {
    const m = JSON.parse(text) as Message;
    if (m.method === "kernel.piece" && m.params) return this.open.get(m.params.id)?.piece?.(m.params.piece);
    if (typeof m.id !== "number") return;
    const o = this.open.get(m.id);
    if (!o) return;
    this.open.delete(m.id);
    if (m.error) o.fail(new WorkerProblem(m.error.data?.code ?? "internal", m.error.message, m.error.data?.data));
    else o.done(m.result);
  }
}

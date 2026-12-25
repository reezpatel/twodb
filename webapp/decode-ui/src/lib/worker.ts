import type { ChatHost } from "@twodb/agent-chat/lib";
import type { Methods, SessionInfo, SessionNews, WorkerInfo } from "@twodb/agent-chat/api";
import { codeOf, HostError, messageOf } from "@twodb/app-kit/lib";
import type { DecodeHost, WorkerPlace } from "../host.ts";
import { Wire } from "./wire.ts";

const PAUSES = [500, 1_000, 2_000, 5_000, 10_000, 20_000];

/** Is only read. After each change it is another object. */
export interface WorkerState {
  sessions: ReadonlyMap<string, SessionInfo>;
  info?: WorkerInfo;
  /** `connecting` only until the first try is over. */
  link: "connecting" | "open" | "lost";
  /** Why it could not be reached. */
  problem?: string;
}

/**
 * One worker: a connection that comes back by itself, and all its sessions. What was seen last stays while it cannot be reached.
 */
export class Worker {
  readonly place: WorkerPlace;
  private readonly host: Pick<DecodeHost, "connect" | "openPage">;
  private readonly pauses: number[];
  private state: WorkerState = { sessions: new Map(), link: "connecting" };
  private tell = new Set<() => void>();
  private heard = new Set<(now: SessionInfo, before: SessionInfo | undefined) => void>();
  private stop: AbortController | undefined;
  private wire: Wire | undefined;
  private tries = 0;
  private looking = false;
  private readonly patience: number;
  private asked = false;
  /** Those who wait until there is a connection. */
  private waiting = new Set<(w: Wire) => void>();
  private skip: (() => void) | undefined;
  private chats = new Map<string, ChatHost>();

  /** `patience`: how long the answer may take after the app was away. */
  constructor(place: WorkerPlace, host: Pick<DecodeHost, "connect" | "openPage">, pauses = PAUSES, patience = 4_000) {
    this.patience = patience;
    this.place = place;
    this.host = host;
    this.pauses = pauses;
  }
  now = () => this.state;
  watch = (tell: () => void) => {
    this.tell.add(tell);
    return () => void this.tell.delete(tell);
  };
  /** Told about each session that changes, but not about those that are there at the start. */
  onSession(f: (now: SessionInfo, before: SessionInfo | undefined) => void) {
    this.heard.add(f);
    return () => void this.heard.delete(f);
  }
  /** Connects until it is stopped. */
  start() {
    if (this.stop) return;
    void this.run((this.stop = new AbortController()).signal);
  }
  end() {
    this.stop?.abort();
    this.stop = undefined;
    this.wire?.close();
    this.wire = undefined;
  }
  /** The connection may have died without a word, such as while a phone slept. Nothing is asked if it still works. */
  look = () => {
    const w = this.wire;
    if (!w) {
      this.tries = 0;
      return void this.skip?.();
    }
    if (this.looking) return;
    this.looking = true;
    const late = setTimeout(() => {
      this.tries = 0;
      w.close();
    }, this.patience);
    w.call("worker.info", {})
      .catch(() => {})
      .finally(() => {
        this.looking = false;
        clearTimeout(late);
      });
  };
  /** Tries at once. */
  again = () => {
    this.tries = 0;
    this.asked = true;
    this.skip?.();
  };

  /** Fails with `offline` if there is no connection. */
  call = async <K extends keyof Methods>(method: K, params: Methods[K]["params"]): Promise<Methods[K] extends { result: infer R } ? R : never> => {
    if (!this.wire) throw new HostError("offline", `The worker ${this.place.name} cannot be reached.`);
    return this.wire.call(method, params);
  };
  /** Waits for a connection, but fails when an open one is lost. */
  stream = async <K extends keyof Methods>(method: K, params: Methods[K]["params"], tell: (piece: Methods[K] extends { piece: infer P } ? P : never) => void, stop: AbortSignal): Promise<void> => {
    if (!this.wire && this.state.link === "lost") throw new HostError("offline", `The worker ${this.place.name} cannot be reached.`);
    const wire = this.wire ?? (await this.linked(stop));
    return wire.stream(method, params, tell as never, stop);
  };
  private linked(stop: AbortSignal) {
    return new Promise<Wire>((done, fail) => {
      const got = (w: Wire) => (stop.removeEventListener("abort", gone), done(w));
      const gone = () => (this.waiting.delete(got), fail(new HostError("cancelled", "Stopped.")));
      this.waiting.add(got);
      stop.addEventListener("abort", gone, { once: true });
    });
  }

  /** One that is not in the list of the worker, such as an archived one that is opened. */
  remember(s: SessionInfo) {
    if (!this.state.sessions.has(s.id)) this.set({ sessions: new Map(this.state.sessions).set(s.id, s) });
  }

  /** The same object for the same session. */
  chat(session: string): ChatHost {
    let c = this.chats.get(session);
    if (!c) this.chats.set(session, (c = chatHost(this, session, this.host.openPage)));
    return c;
  }

  private async run(stop: AbortSignal) {
    while (!stop.aborted) {
      try {
        const asked = this.asked;
        this.asked = false;
        const wire = new Wire(await this.host.connect(this.place.id, stop, asked));
        if (stop.aborted) return wire.close();
        const info = await wire.call("worker.info", {});
        this.wire = wire;
        this.set({ info });
        try {
          await wire.stream("worker.session.watch", {}, (n) => this.news(n, wire), stop);
          throw new HostError("offline", "The worker ended the connection.");
        } finally {
          this.wire = undefined;
          wire.close();
        }
      } catch (e) {
        if (stop.aborted) return;
        this.set({ link: "lost", problem: codeOf(e) === "offline" ? undefined : messageOf(e) });
      }
      await new Promise<void>((r) => {
        const t = setTimeout(r, this.pauses[Math.min(this.tries++, this.pauses.length - 1)]);
        this.skip = () => (clearTimeout(t), r());
        stop.addEventListener("abort", this.skip, { once: true });
      });
    }
  }
  private news(n: SessionNews, wire: Wire) {
    const sessions = new Map(n.kind === "all" ? [] : this.state.sessions);
    if (n.kind === "all") {
      const before = this.state.info && this.state.sessions;
      for (const s of n.sessions) sessions.set(s.id, s);
      this.tries = 0;
      this.set({ sessions, link: "open", problem: undefined });
      for (const w of [...this.waiting]) w(wire);
      this.waiting.clear();
      // What happened while there was no connection.
      if (before?.size) for (const s of n.sessions) if (before.get(s.id)?.last !== s.last || before.get(s.id)?.status !== s.status) this.say(s, before.get(s.id));
    } else if (n.kind === "changed") {
      const before = sessions.get(n.session.id);
      if (n.session.archived && !before) return;
      sessions.set(n.session.id, n.session);
      this.set({ sessions });
      this.say(n.session, before);
    } else if (n.kind === "deleted") {
      sessions.delete(n.id);
      this.chats.delete(n.id);
      this.set({ sessions });
    }
  }
  private say(now: SessionInfo, before: SessionInfo | undefined) {
    for (const h of [...this.heard]) h(now, before);
  }
  private set(more: Partial<WorkerState>) {
    this.state = { ...this.state, ...more };
    for (const t of [...this.tell]) t();
  }
}

function chatHost(w: Worker, session: string, openPage: (address: string) => void): ChatHost {
  const folder = () => w.now().sessions.get(session)?.folder ?? "";
  return {
    open: (after, most, tell, stop) => w.stream("worker.session.open", { session, after, most }, tell, stop),
    prompt: (id, parts) => w.call("worker.session.prompt", { session, id, parts }),
    answer: (question, answers) => w.call("worker.session.answer", { session, question, answers }),
    stop: () => w.call("worker.session.cancel", { session }),
    sendNow: () => w.call("worker.session.send_now", { session }),
    changeQueue: (id, parts) => w.call("worker.session.change_queue", { session, id, parts }),
    wake: () => w.call("worker.session.wake", { session }),
    setOption: (option, value) => w.call("worker.session.set_option", { session, option, value }),
    seen: (n) => w.call("worker.session.seen", { session, n }),
    commands: () => w.call("worker.compose.commands", { agent: w.now().sessions.get(session)?.agent ?? "", folder: folder(), session }),
    find: (text) => w.call("worker.compose.find", { folder: folder(), session, text }),
    upload: async (file) => w.call("worker.files.upload", { name: file.name || "file", kind: file.type || "application/octet-stream", data: await base64(file) }),
    openPage,
  };
}
async function base64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  // In parts, as a call cannot have so many arguments.
  for (let i = 0; i < bytes.length; i += 30_000) text += String.fromCharCode(...bytes.subarray(i, i + 30_000));
  return btoa(text);
}

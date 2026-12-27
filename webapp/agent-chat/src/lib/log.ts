import { codeOf, messageOf } from "@twodb/app-kit/lib";
import type { Answered, LogEntry, OpenPiece, PlanStep, PromptPart, QuestionCard, Sender, Status, ToolCall } from "../api/worker.ts";
import type { ChatHost } from "./host.ts";

/** One thing in the chat. A changed one is a new object with the same `key`. */
export type Row = { key: string; at: number } & (
  | { type: "user"; parts: PromptPart[]; from: Sender }
  /** `live`: still being written. */
  | { type: "text" | "thinking"; text: string; live: boolean }
  /** `output`: what it has written so far. `child`: the chat of the sub-agent that it started. */
  | { type: "tool"; call: ToolCall; output: string; child?: { session: string; title: string } }
  | { type: "question"; card: QuestionCard; answered?: { answers: Answered[]; by: string | null }; over: boolean }
  | { type: "child"; session: string; title: string }
  | { type: "shortened" }
  /** The agent has made its plan or changed it. */
  | { type: "plan"; done: number; of: number }
  | { type: "note"; text: string; warning: boolean }
  | { type: "pull_request"; url: string; linked: boolean }
  | { type: "end"; status: Status; why: string | null }
);
export type RowOf<T extends Row["type"]> = Extract<Row, { type: T }>;

/** Is only read. After each change it is another object. */
export interface Shown {
  rows: readonly Row[];
  plan: readonly PlanStep[];
  /** There are older ones that were not loaded. */
  older: boolean;
  /** Everything old is there. */
  ready: boolean;
  /** The last number. */
  last: number;
  /** Nothing new comes at the moment. */
  offline: boolean;
  /** Why it cannot be shown. */
  error?: string;
  deleted: boolean;
}

const EMPTY: Shown = { rows: [], plan: [], older: false, ready: false, last: 0, offline: false, deleted: false };
/** So many entries at first. */
const FIRST = 400;
const PAUSES = [500, 1_000, 2_000, 5_000, 10_000];

/** What to show of a log. Entries come in their order; one that is already there is ignored. */
export class Rows {
  rows: Row[] = [];
  plan: PlanStep[] = [];
  last = 0;
  first = 0;
  /** Where the row of a message, call or question is. */
  private at = new Map<string, number>();
  private open: string | undefined;

  /** `false`: it does not follow what is here, so all of it has to be read again. */
  add(entries: LogEntry[]): boolean {
    for (const e of entries) {
      if (e.n <= this.last) continue;
      if (this.last && e.n !== this.last + 1) return false;
      this.first ||= e.n;
      this.last = e.n;
      this.one(e);
    }
    return true;
  }
  live(of: string, thinking: boolean, text: string) {
    const i = this.at.get(of);
    const old = i === undefined ? undefined : this.rows[i];
    if (old?.type === "tool") {
      if (old.call.state === "pending" || old.call.state === "running") this.rows[i!] = { ...old, output: old.output + text };
    } else if (old?.type === "text" || old?.type === "thinking") {
      // Without `live` it is already final, and this is only late.
      if (old.live) this.rows[i!] = { ...old, text: old.text + text };
    } else this.put(of, { key: of, at: 0, type: thinking ? "thinking" : "text", text, live: true });
  }
  void(of: string[]) {
    for (const id of of) {
      const i = this.at.get(id);
      const old = i === undefined ? undefined : this.rows[i];
      if (old?.type === "tool") this.rows[i!] = { ...old, output: "" };
      else if (old && "live" in old && old.live) this.remove(i!);
    }
  }
  /** When the connection is lost: what was live comes again. */
  noLive() {
    this.void([...this.at.keys()]);
  }

  private put(id: string, row: Row) {
    const i = this.at.get(id);
    if (i === undefined) {
      this.at.set(id, this.rows.length);
      this.rows.push(row);
    } else this.rows[i] = row;
  }
  private remove(i: number) {
    this.rows.splice(i, 1);
    for (const [id, n] of this.at) {
      if (n === i) this.at.delete(id);
      else if (n > i) this.at.set(id, n - 1);
    }
  }
  /** Final ones come before those that are still being written. */
  private push(row: Row, id?: string) {
    let i = this.rows.length;
    for (let r = this.rows[i - 1]; r && "live" in r && r.live; r = this.rows[i - 1]) i--;
    if (i < this.rows.length) {
      this.rows.splice(i, 0, row);
      for (const [other, n] of this.at) if (n >= i) this.at.set(other, n + 1);
    } else this.rows.push(row);
    if (id !== undefined) this.at.set(id, i);
  }
  /** The question cannot be answered any more. */
  private closeQuestion() {
    const i = this.open === undefined ? undefined : this.at.get(this.open);
    const row = i === undefined ? undefined : this.rows[i];
    if (row?.type === "question") this.rows[i!] = { ...row, over: true };
    this.open = undefined;
  }
  private one({ n, at, item }: LogEntry) {
    const key = `n${n}`;
    switch (item.type) {
      case "user":
        return this.push({ key, at, type: "user", parts: item.parts, from: item.from });
      case "text":
      case "thinking": {
        const i = this.at.get(item.of);
        const old = i === undefined ? undefined : this.rows[i];
        const row: Row = { key: item.of, at, type: item.type, text: item.text, live: false };
        // The live one goes to the end of what is final.
        if (old && "live" in old && old.live) this.remove(i!);
        else if (old) return void (this.rows[i!] = row);
        return this.push(row, item.of);
      }
      case "tool": {
        const i = this.at.get(item.call);
        const old = i === undefined ? undefined : this.rows[i];
        if (old?.type === "tool") this.rows[i!] = { ...old, call: item, output: item.state === "running" ? old.output : "" };
        else {
          if (old) this.remove(i!);
          this.push({ key: item.call, at, type: "tool", call: item, output: "" }, item.call);
        }
        return;
      }
      case "plan":
        this.plan = item.steps;
        if (!item.steps.length) return;
        // Several changes without anything between them are one.
        if (this.rows.at(-1)?.type === "plan") this.rows.pop();
        return this.push({ key, at, type: "plan", done: item.steps.filter((s) => s.state === "completed").length, of: item.steps.length });
      case "question":
        this.closeQuestion();
        this.open = `question ${item.question}`;
        return this.push({ key, at, type: "question", card: item, over: false }, this.open);
      case "answered": {
        const id = `question ${item.question}`;
        const i = this.at.get(id);
        const old = i === undefined ? undefined : this.rows[i];
        if (old?.type === "question" && !old.answered) this.rows[i!] = { ...old, answered: { answers: item.answers, by: item.by }, over: true };
        if (this.open === id) this.open = undefined;
        return;
      }
      case "child": {
        const i = item.call === null ? undefined : this.at.get(item.call);
        const old = i === undefined ? undefined : this.rows[i];
        const child = { session: item.session, title: item.title };
        if (old?.type === "tool") this.rows[i!] = { ...old, child };
        else this.push({ key, at, type: "child", ...child });
        return;
      }
      case "shortened":
        return this.push({ key, at, type: "shortened" });
      case "note":
        return this.push({ key, at, type: "note", text: item.text, warning: item.warning });
      case "pull_request":
        return this.push({ key, at, type: "pull_request", url: item.url, linked: item.linked });
      case "end":
        this.closeQuestion();
        return this.push({ key, at, type: "end", status: item.status, why: item.why });
      default:
        // From a newer version.
        return;
    }
  }
}

/** The question that waits for an answer. */
export function openQuestion(rows: readonly Row[]): RowOf<"question"> | undefined {
  return rows.findLast((r): r is RowOf<"question"> => r.type === "question" && !r.over);
}

/** Follows the log of one chat, also after the connection was lost. */
export class Log {
  private shown: Shown = EMPTY;
  private rows = new Rows();
  private most = FIRST;
  private tell = new Set<() => void>();
  private stop: AbortController | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;
  private readonly host: Pick<ChatHost, "open">;
  /** Changes are shown at most this often. */
  private readonly every: number;
  private readonly pauses: number[];
  constructor(host: Pick<ChatHost, "open">, every = 40, pauses = PAUSES) {
    this.host = host;
    this.every = every;
    this.pauses = pauses;
  }

  now = () => this.shown;
  /** It is followed as long as somebody watches. */
  watch = (tell: () => void) => {
    this.tell.add(tell);
    if (this.tell.size === 1) void this.follow();
    return () => {
      this.tell.delete(tell);
      if (!this.tell.size) {
        this.stop?.abort();
        this.stop = undefined;
      }
    };
  };
  /** Loads the older ones, too. */
  more = () => {
    if (!this.shown.older) return;
    this.most *= 4;
    this.again();
  };
  /** Tries at once, e.g. when the connection is back. */
  again = () => {
    this.stop?.abort();
    if (this.tell.size) void this.follow();
  };

  private async follow() {
    const stop = (this.stop = new AbortController());
    while (!stop.signal.aborted) {
      // All of it again if older ones are wanted. Until it is there, the old one stays.
      const whole = !this.rows.last || this.most > this.loaded;
      const most = this.most;
      const rows = whole ? new Rows() : this.rows;
      if (!whole) rows.noLive();
      let wrong = false;
      const one = new AbortController();
      try {
        await this.host.open(
          rows.last,
          whole ? most : undefined,
          (p) => {
            if (stop.signal.aborted || wrong) return;
            if (!this.take(rows, p)) {
              // The log is another one, or a part is missing.
              wrong = true;
              this.loaded = 0;
              return one.abort();
            }
            if (p.kind === "ready") {
              this.tries = 0;
              this.rows = rows;
              if (whole) this.loaded = most;
              this.change({ ready: true, offline: false, error: undefined });
            } else if (rows === this.rows || !this.shown.ready) {
              this.rows = rows;
              this.change({});
            }
          },
          AbortSignal.any([stop.signal, one.signal]),
        );
        if (!stop.signal.aborted && !wrong) return this.change({ deleted: true });
      } catch (e) {
        if (stop.signal.aborted) return;
        if (["worker.session_missing", "chat.missing"].includes(codeOf(e) ?? "")) return this.change({ deleted: true });
        if (!wrong) this.change({ offline: true, error: codeOf(e) === "offline" ? undefined : messageOf(e) });
      }
      await new Promise<void>((r) => {
        const t = setTimeout(r, this.pauses[Math.min(this.tries++, this.pauses.length - 1)]);
        stop.signal.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
      });
    }
  }
  /** With how many the log was read. */
  private loaded = 0;

  private take(rows: Rows, p: OpenPiece): boolean {
    if (p.kind === "log") {
      // Older numbers than what is here: from another life of this chat.
      if (rows.last && p.entries.length && p.entries.at(-1)!.n <= rows.last) return false;
      return rows.add(p.entries);
    }
    if (p.kind === "live") rows.live(p.of, p.thinking, p.text);
    else if (p.kind === "void") rows.void(p.of);
    return true;
  }
  private waiting: Partial<Shown> = {};
  private change(more: Partial<Shown>) {
    Object.assign(this.waiting, more);
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const { rows, plan, last, first } = this.rows;
      this.shown = { ...this.shown, ...this.waiting, rows: [...rows], plan, last, older: first > 1 };
      this.waiting = {};
      for (const t of [...this.tell]) t();
    }, this.every);
  }
}

// The draft in the editor: what is there now, undo, and saving by itself.
import type { Graph, Problem, Rules, Saved } from "../api/kinetic.ts";

export interface Content {
  graph: Graph;
  rules: Rules;
}
export type SaveState = "saved" | "saving" | "waiting" | "offline" | "conflict" | "failed";
export interface DraftNow extends Content {
  revision: number;
  problems: Problem[];
  state: SaveState;
  /** Why it could not be saved. */
  why?: string;
  canUndo: boolean;
  canRedo: boolean;
  /** Another number after undo and the like: fields that keep their own text begin again. */
  turn: number;
}
export interface Saver {
  save(content: Content, revision: number): Promise<Saved>;
  codeOf(e: unknown): string | undefined;
  messageOf(e: unknown): string;
}
const STEPS = 100;

/** One request at a time. What changes meanwhile goes with the next one. */
export class Draft {
  #now: DraftNow;
  #past: { content: Content; mark: string | undefined; at: number }[] = [];
  #future: Content[] = [];
  #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | undefined;
  #sent: Content;
  #closed = false;
  #saver: Saver;
  #pause: number;
  constructor(saver: Saver, content: Content, revision: number, problems: Problem[], pause = 600) {
    this.#saver = saver;
    this.#pause = pause;
    this.#sent = content;
    this.#now = { ...content, revision, problems, state: "saved", canUndo: false, canRedo: false, turn: 0 };
  }
  now = () => this.#now;
  listen = (tell: () => void) => {
    this.#listeners.add(tell);
    return () => void this.#listeners.delete(tell);
  };
  get unsaved() {
    return this.#now.graph !== this.#sent.graph || this.#now.rules !== this.#sent.rules;
  }
  #set(change: Partial<DraftNow>) {
    this.#now = { ...this.#now, ...change, canUndo: this.#past.length > 0, canRedo: this.#future.length > 0 };
    for (const l of this.#listeners) l();
  }
  /** Changes with the same `mark` shortly after each other are one step for undo, e.g. while typing in a field. */
  change(content: Partial<Content>, mark?: string, at = Date.now()) {
    const last = this.#past.at(-1);
    if (mark && last?.mark === mark && at - last.at < 1500 && !this.#future.length) last.at = at;
    else {
      this.#past = [...this.#past.slice(1 - STEPS), { content: { graph: this.#now.graph, rules: this.#now.rules }, mark, at }];
      this.#future = [];
    }
    this.#set(content);
    this.#plan();
  }
  undo() {
    const last = this.#past.pop();
    if (!last) return;
    this.#future.push({ graph: this.#now.graph, rules: this.#now.rules });
    this.#set({ ...last.content, turn: this.#now.turn + 1 });
    this.#plan();
  }
  redo() {
    const next = this.#future.pop();
    if (!next) return;
    this.#past.push({ content: { graph: this.#now.graph, rules: this.#now.rules }, mark: undefined, at: 0 });
    this.#set({ ...next, turn: this.#now.turn + 1 });
    this.#plan();
  }
  /** What the server has now, e.g. after a version was brought back or somebody else changed it. */
  replace(content: Content, revision: number, problems: Problem[]) {
    clearTimeout(this.#timer);
    this.#sent = content;
    this.#past.push({ content: { graph: this.#now.graph, rules: this.#now.rules }, mark: undefined, at: 0 });
    this.#future = [];
    this.#set({ ...content, revision, problems, state: "saved", why: undefined, turn: this.#now.turn + 1 });
  }
  /** What is wrong with it can change without the draft, e.g. after a credential was made. */
  check(revision: number, problems: Problem[]) {
    if (this.#now.state === "saved" && this.#now.revision === revision) this.#set({ problems });
  }
  /** Goes on from this revision, so what is here replaces what somebody else saved. */
  keepMine(revision: number) {
    this.#set({ revision, state: "waiting" });
    return this.flush();
  }
  #plan(wait = this.#pause) {
    if (this.#now.state === "conflict" || this.#closed) return;
    clearTimeout(this.#timer);
    if (!this.unsaved) return this.#running ? undefined : this.#set({ state: "saved" });
    if (!this.#running) this.#set({ state: "waiting" });
    this.#timer = setTimeout(() => void this.flush(), wait);
  }
  /** Saves now. Afterwards everything is saved, or `state` says why not. */
  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    while (this.#running) await this.#running;
    if (!this.unsaved || this.#now.state === "conflict") return;
    this.#running = this.#save().finally(() => (this.#running = undefined));
    await this.#running;
    if (this.unsaved && this.#now.state === "saving") await this.flush();
  }
  async #save() {
    const { graph, rules, revision } = this.#now;
    this.#set({ state: "saving", why: undefined });
    try {
      const r = await this.#saver.save({ graph, rules }, revision);
      this.#sent = { graph, rules };
      this.#set({ revision: r.revision, problems: r.problems, state: this.unsaved ? "saving" : "saved" });
    } catch (e) {
      const code = this.#saver.codeOf(e);
      this.#set({ state: code === "kinetic.changed_meanwhile" ? "conflict" : code === "offline" ? "offline" : "failed", why: this.#saver.messageOf(e) });
      if (code === "offline" && !this.#closed) this.#timer = setTimeout(() => void this.flush(), 5000);
    }
  }
  /** After `close`, if the screen comes back. */
  open() {
    this.#closed = false;
  }
  close() {
    this.#closed = true;
    clearTimeout(this.#timer);
    return this.flush();
  }
}

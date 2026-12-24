import { codeOf } from "@twodb/app-kit/lib";
import type { DraftRow } from "../api/engage.ts";

export type SaveState = "same" | "waiting" | "saving" | "saved" | "changed_elsewhere" | "failed";

/**
 * Saves a draft some time after the last change. Only one save runs at a time, and each says which version
 * it is based on, so nothing written on another device is lost without asking.
 */
export class DraftSaver {
  draft: DraftRow;
  state: SaveState = "same";
  /** Whether it is on the screen. */
  open = false;
  problem: unknown;
  /** The version at the server, or null if it was never saved. */
  #readAt: number | null;
  #save: (draft: DraftRow, readAt: number | null) => Promise<DraftRow>;
  /** Called after each change. Whoever shows the draft sets it; there is only one saver for each draft. */
  tell: () => void;
  #wait: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | undefined;
  #dirty = false;
  #ended = false;

  constructor(draft: DraftRow, readAt: number | null, save: (draft: DraftRow, readAt: number | null) => Promise<DraftRow>, tell: () => void, wait = 2000) {
    [this.draft, this.#readAt, this.#save, this.tell, this.#wait] = [draft, readAt, save, tell, wait];
  }
  get exists() {
    return this.#readAt !== null;
  }
  get readAt() {
    return this.#readAt;
  }
  get ended() {
    return this.#ended;
  }
  /** Whether something is only here. */
  get unsaved() {
    return !this.#ended && (this.#dirty || !!this.#running);
  }
  change(part: Partial<DraftRow>) {
    this.draft = { ...this.draft, ...part };
    this.#dirty = true;
    if (this.state === "changed_elsewhere" || this.#ended) return this.tell(); // the user has to decide first
    this.#later(this.#wait);
    if (!this.#running) this.#set("waiting");
  }
  /** Saves now, if there is something to save. Fails if that is not possible. */
  async flush(force = false): Promise<void> {
    if (force && !this.exists) this.#dirty = true;
    clearTimeout(this.#timer);
    while (this.#running) await this.#running;
    if (this.#ended) return;
    if (this.state === "changed_elsewhere") throw this.problem;
    if (!this.#dirty) return;
    this.#running = this.#run();
    await this.#running;
    if (this.problem) throw this.problem;
    if (this.#dirty) return this.flush();
  }
  /** Overwrites what was written elsewhere. */
  async keepMine(theirs: number): Promise<void> {
    this.#readAt = theirs;
    this.#dirty = true;
    this.problem = undefined;
    this.#set("waiting");
    await this.flush();
  }
  /** After it was sent or deleted, nothing may be saved any more. */
  end() {
    this.#ended = true;
    clearTimeout(this.#timer);
  }
  /** Waits for a save that is on its way. Only then is it known whether the draft exists. */
  async settled(): Promise<void> {
    while (this.#running) await this.#running;
  }

  async #run() {
    this.#dirty = false;
    this.#set("saving");
    try {
      const saved = await this.#save(this.draft, this.#readAt);
      this.#readAt = saved.edited_at;
      this.draft = { ...this.draft, edited_at: saved.edited_at, state: saved.state, problem: saved.problem };
      this.problem = undefined;
      this.#set(this.#dirty ? "waiting" : "saved");
    } catch (e) {
      this.#dirty = true;
      this.problem = e;
      const code = codeOf(e) ?? "";
      // Trying again does not help if somebody else changed, sent or deleted it.
      const elsewhere = code === "engage.draft_changed" || (this.exists && (code === "engage.already_sent" || code === "engage.not_found"));
      this.#set(elsewhere ? "changed_elsewhere" : "failed");
      if (this.state === "failed") this.#later(this.#wait * 3);
    } finally {
      this.#running = undefined;
    }
  }
  #later(wait: number) {
    clearTimeout(this.#timer);
    if (!this.#ended) this.#timer = setTimeout(() => void this.flush().catch(() => {}), wait);
  }
  #set(state: SaveState) {
    this.state = state;
    this.tell();
  }
}

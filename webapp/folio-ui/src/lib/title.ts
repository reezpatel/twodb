import { codeOf, messageOf } from "@twodb/app-kit/lib";

export interface Named {
  title: string;
  icon: string;
}
export interface TitleOptions {
  save: (named: Named) => Promise<unknown>;
  /** After each change, also of what is saved. */
  tell: () => void;
  onError?: (e: unknown) => void;
  pause?: number;
  retry?: number;
}
const same = (a: Named, b: Named) => a.title === b.title && a.icon === b.icon;

/** Saves title and icon of a page while they are written. The last one who writes wins, as the server has no versions of them. */
export class Title {
  now: Named;
  reason?: string;
  private saved: Named;
  private work: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failed = 0;
  private ended = false;
  private o: TitleOptions;
  constructor(start: Named, o: TitleOptions) {
    this.o = o;
    this.now = this.saved = { title: start.title, icon: start.icon };
  }
  hasUnsaved = () => !same(this.now, this.saved);
  set(part: Partial<Named>) {
    this.now = { ...this.now, ...part };
    this.soon(this.o.pause ?? 600);
    this.o.tell();
  }
  /** What the server has. What is being written here stays. */
  theirs({ title, icon }: Named) {
    if (this.work || this.hasUnsaved()) return;
    const next = { title, icon };
    if (same(next, this.now)) return;
    this.now = this.saved = next;
    this.o.tell();
  }
  async flush(): Promise<boolean> {
    for (let i = 0; i < 5 && this.hasUnsaved(); i++) {
      const was = this.failed;
      await this.run();
      if (this.failed > was) break;
    }
    return !this.hasUnsaved();
  }
  tryNow = () => void (this.hasUnsaved() && this.run());
  end() {
    this.ended = true;
    clearTimeout(this.timer);
  }
  private soon(ms: number) {
    clearTimeout(this.timer);
    if (!this.ended) this.timer = setTimeout(() => void this.run(), ms);
  }
  private run(): Promise<void> {
    clearTimeout(this.timer);
    return (this.work ??= this.turn());
  }
  private async turn() {
    const sent = this.now;
    try {
      if (!same(sent, this.saved)) await this.o.save(sent);
      this.saved = sent;
      this.failed = 0;
      this.reason = undefined;
    } catch (e) {
      this.failed++;
      this.reason = codeOf(e) === "offline" ? "No connection" : messageOf(e);
      if (codeOf(e) !== "offline" && !this.ended) this.o.onError?.(e);
    }
    this.work = undefined;
    if (this.ended) return;
    if (this.failed) this.soon(Math.min((this.o.retry ?? 1000) * 2 ** Math.min(this.failed - 1, 5), 20_000));
    else if (this.hasUnsaved()) this.soon(this.o.pause ?? 600);
    this.o.tell();
  }
}

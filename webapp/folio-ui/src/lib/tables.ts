import type { News, RowInfo, ViewInfo } from "../api/folio.ts";
import type { Host } from "../host.ts";
import { Table, type Follower } from "./table.ts";

/** One row that is shown alone, such as the properties of a page. */
export class OneRow implements Follower {
  row: RowInfo;
  private listeners = new Set<() => void>();
  constructor(row: RowInfo) {
    this.row = row;
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.row;
  patch(rows: readonly RowInfo[]) {
    const next = rows.find((r) => r.id === this.row.id);
    if (!next) return;
    this.row = next;
    this.listeners.forEach((l) => l());
  }
  // The page is read again by itself.
  refresh() {}
  remove() {}
  end() {
    this.listeners.clear();
  }
}

export interface ViewSaverOptions {
  save: (view: ViewInfo) => Promise<unknown>;
  onSaved: (view: ViewInfo) => void;
  onProblem: (e: unknown) => void;
  tell: () => void;
  pause?: number;
}
/** Saves views a moment after they were changed. Only the parts that were changed here are put over what others save. */
export class ViewSaver {
  private o: ViewSaverOptions;
  private parts = new Map<string, Partial<ViewInfo>>();
  private known: readonly ViewInfo[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private work: Promise<void> | undefined;
  constructor(o: ViewSaverOptions) {
    this.o = o;
  }
  hasUnsaved = () => this.parts.size > 0;
  /** The views as they are shown. */
  shown(views: readonly ViewInfo[]): readonly ViewInfo[] {
    this.known = views;
    return this.parts.size ? views.map((v) => (this.parts.has(v.id) ? { ...v, ...this.parts.get(v.id) } : v)) : views;
  }
  change(id: string, part: Partial<ViewInfo>) {
    this.parts.set(id, { ...this.parts.get(id), ...part });
    this.o.tell();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.o.pause ?? 400);
  }
  forget(id: string) {
    this.parts.delete(id);
  }
  flush(): Promise<void> {
    clearTimeout(this.timer);
    return (this.work ??= this.turn().finally(() => (this.work = undefined)));
  }
  private async turn() {
    for (const [id, part] of this.parts) {
      const old = this.known.find((v) => v.id === id);
      if (old)
        try {
          const view = { ...old, ...part };
          await this.o.save(view);
          this.o.onSaved(view);
        } catch (e) {
          this.o.onProblem(e);
        }
      // Changed again while it was on its way.
      if (this.parts.get(id) !== part) return void (this.timer = setTimeout(() => void this.flush(), this.o.pause ?? 400));
      this.parts.delete(id);
      this.o.tell();
    }
  }
}

export interface TablesOptions {
  host: Host;
  onError: (e: unknown) => void;
  onNotice: (text: string, wrong?: boolean) => void;
  onSavedView: (database: string, view: ViewInfo) => void;
}
/** All databases of one space that were shown. */
export class Tables {
  readonly o: TablesOptions;
  private all = new Map<string, Table>();
  private views = new Map<string, ViewSaver>();
  constructor(o: TablesOptions) {
    this.o = o;
  }
  get(database: string): Table {
    let t = this.all.get(database);
    if (!t) this.all.set(database, (t = new Table({ host: this.o.host, database, onError: this.o.onError, onNotice: this.o.onNotice })));
    return t;
  }
  viewsOf(database: string): ViewSaver {
    let v = this.views.get(database);
    if (!v) {
      const table = this.get(database);
      v = new ViewSaver({
        save: (view) => this.o.host.call("folio.view.save", { database, view }),
        onSaved: (view) => this.o.onSavedView(database, view),
        onProblem: (e) => (this.o.onError(e), this.o.onNotice(`The view was not saved: ${e instanceof Error ? e.message : "something went wrong"}`, true)),
        tell: () => table.touch(),
      });
      this.views.set(database, v);
    }
    return v;
  }
  news(n: News) {
    if (n === "Ready" || n === "LoadAgain") this.all.forEach((t) => t.news());
    else if (typeof n === "object" && "Database" in n) this.all.get(n.Database.id)?.news();
    else if (typeof n === "object" && "Rows" in n) this.all.get(n.Rows.database)?.news();
  }
  hasUnsaved = () => [...this.all.values()].some((t) => t.hasUnsaved()) || [...this.views.values()].some((v) => v.hasUnsaved());
  tryNow = () => this.all.forEach((t) => t.tryNow());
  async flush(): Promise<boolean> {
    await Promise.all([...this.views.values()].map((v) => v.flush()));
    return (await Promise.all([...this.all.values()].map((t) => t.flush()))).every(Boolean);
  }
  end() {
    this.all.forEach((t) => t.end());
    this.all.clear();
    this.views.clear();
  }
}

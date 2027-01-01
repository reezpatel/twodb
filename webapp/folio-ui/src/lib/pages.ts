import { codeOf } from "@twodb/app-kit/lib";
import type { ColumnInfo, News, PageInfo, PageText, ViewInfo } from "../api/folio.ts";
import type { Area, Host } from "../host.ts";
import { listen } from "./live.ts";
import { PageStore, type PageOptions, type PageState } from "./page.ts";
import { today } from "./rows.ts";
import { OneRow, Tables } from "./tables.ts";
import { Title } from "./title.ts";
import type { PageId } from "./tree.ts";

/** What a screen knows about a page that is open. */
export interface OpenState {
  /** Once its text is there. */
  store?: PageStore;
  /** Why it could not be read. */
  error?: unknown;
  gone: boolean;
  title: string;
  icon: string;
  status: PageState["status"];
  reason?: string;
  /** What the server said about it, also for rows, which are not in the menu. */
  page?: PageInfo;
  path: readonly PageInfo[];
  /** Its properties. */
  row?: OneRow;
  columns: readonly ColumnInfo[];
}
/** A page that is shown, or was shown and is not saved yet. */
export class OpenPage {
  users = 0;
  store?: PageStore;
  state!: OpenState;
  readonly title: Title;
  private error?: unknown;
  private gone = false;
  private listeners = new Set<() => void>();
  private ended = false;
  private missed = false;
  private text?: Pick<PageText, "page" | "path" | "columns">;
  private row?: OneRow;
  private unfollow?: () => void;
  private later: ReturnType<typeof setTimeout> | undefined;
  readonly id: PageId;
  private all: OpenPages;
  constructor(id: PageId, all: OpenPages, info: Pick<PageInfo, "title" | "icon">) {
    this.id = id;
    this.all = all;
    const { host, onError, times } = all.o;
    this.title = new Title(info, { ...times, save: async (named) => all.o.onNamed(await host.call("folio.page.change", { id, ...named })), tell: () => this.show(), onError });
    this.show();
    void this.load();
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;
  hasUnsaved = () => this.title.hasUnsaved() || !!this.store?.hasUnsaved();
  load = async () => {
    const { host, onError, onNotice, times } = this.all.o;
    this.error = undefined;
    this.show();
    try {
      const text = await host.call("folio.page.get", { id: this.id, today: today() });
      if (this.ended || this.store) return;
      this.gone = false;
      this.read(text);
      this.store = new PageStore({ host, text, onError, onNotice, onText: (t) => this.read(t), ...times });
      this.store.subscribe(() => this.show());
      // Something may have come between reading and now.
      if (this.missed) this.store.news();
    } catch (e) {
      this.gone = codeOf(e) === "folio.not_found";
      this.error = e;
      onError(e);
    }
    this.show();
  };
  /** What is not the text of the page. */
  private read(text: PageText) {
    this.title.theirs(text.page);
    this.text = text;
    const { tables } = this.all;
    if (text.row && text.page.database) {
      const table = tables.get(text.page.database);
      table.know(text.titles);
      if (this.row && this.moved === text.page.database) this.row.patch([text.row]);
      else {
        this.unfollow?.();
        this.moved = text.page.database;
        this.row = new OneRow(text.row);
        this.unfollow = table.follow(this.row);
      }
    } else this.row = undefined;
    this.show();
  }
  private moved?: string;
  /** The row may have changed. That is said after each save of the text too, so not too often. */
  rowNews() {
    this.later ??= setTimeout(() => ((this.later = undefined), this.news()), this.all.o.times?.pause ?? 1200);
  }
  news(blocks?: string[]) {
    if (this.store) this.store.news(blocks);
    else if (this.error) void this.load();
    else this.missed = true;
  }
  tryNow() {
    this.store?.tryNow();
    this.title.tryNow();
    if (this.error) void this.load();
  }
  async flush(): Promise<boolean> {
    const all = await Promise.all([this.title.flush(), this.store?.flush() ?? true]);
    return all.every(Boolean);
  }
  end() {
    this.ended = true;
    clearTimeout(this.later);
    this.unfollow?.();
    this.store?.end();
    this.title.end();
  }
  private show() {
    const s = this.store?.state;
    const named = this.title.hasUnsaved();
    const status = s?.status === "unsaved" || (named && this.title.reason) ? "unsaved" : s?.status === "saving" || named ? "saving" : "saved";
    this.state = { store: this.store, error: this.error, gone: this.gone || !!s?.gone, ...this.title.now, status, reason: status === "unsaved" ? (s?.reason ?? this.title.reason) : undefined, page: this.text?.page, path: this.text?.path ?? [], row: this.row, columns: this.text?.columns ?? [] };
    this.listeners.forEach((l) => l());
    this.all.changed(this);
  }
}

export interface OpenPagesOptions {
  host: Host;
  /** What was read may be another one now. */
  onNews: (areas: Area[]) => void;
  /** The server has a new title or icon. */
  onNamed: (page: PageInfo) => void;
  onError: (e: unknown) => void;
  onNotice: (text: string, wrong?: boolean) => void;
  onSavedView?: (database: string, view: ViewInfo) => void;
  /** Shorter in tests. */
  times?: Pick<PageOptions, "pause" | "most" | "retry"> & { silence?: number };
}
export interface PagesState {
  online: boolean;
  /** Titles and icons that are not saved yet. */
  named: ReadonlyMap<PageId, { title: string; icon: string }>;
  /** Pages that are not shown and could not be saved. */
  waiting: readonly { id: PageId; title: string }[];
}
/** All pages of one space that are open, and what others change there. */
export class OpenPages {
  state: PagesState = { online: true, named: new Map(), waiting: [] };
  private pages = new Map<PageId, OpenPage>();
  private listeners = new Set<() => void>();
  private live: ReturnType<typeof listen> | undefined;
  private saving: Promise<boolean> | undefined;
  private generation = 0;
  private disposed = false;
  /** Files on their way, and the like. */
  private busy = new Set<string>();
  readonly o: OpenPagesOptions;
  readonly tables: Tables;
  constructor(o: OpenPagesOptions) {
    this.o = o;
    this.tables = new Tables({ host: o.host, onError: o.onError, onNotice: o.onNotice, onSavedView: (d, v) => o.onSavedView?.(d, v) });
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;

  /** Ends every writer of this space, after a save that is already going. */
  dispose = async () => {
    if (this.live || this.disposed) return;
    // A development remount may start this space again while its save is finishing.
    const generation = this.generation;
    await this.saving;
    if (this.live || this.disposed || this.generation !== generation) return;
    this.disposed = true;
    this.pages.forEach((p) => p.end());
    this.pages.clear();
    this.tables.end();
  };
  /** Gives a function that ends it. After that, it can be started again at once. */
  start(): () => void {
    this.generation++;
    this.disposed = false;
    const live = listen(this.o.host, { tell: (n) => this.news(n), online: (online) => this.set({ online }), onError: this.o.onError, retry: this.o.times?.retry, silence: this.o.times?.silence });
    this.live = live;
    return () => {
      live.end();
      if (this.live === live) this.live = undefined;
      // What is not saved now is given up; the user was asked before.
      setTimeout(() => void this.dispose());
    };
  }
  /** Shows a page. Each call needs a `release`. */
  open(info: Pick<PageInfo, "id" | "title" | "icon">): OpenPage {
    let page = this.pages.get(info.id);
    const isNew = !page;
    if (!page) this.pages.set(info.id, (page = new OpenPage(info.id, this, info)));
    page.users++;
    this.look();
    // For those who asked with `find` before it was open.
    if (isNew) this.tell();
    return page;
  }
  /** It stays until everything is saved. */
  release(page: OpenPage) {
    page.users--;
    void page.flush().then(() => this.changed(page));
    this.look();
  }
  /** `subscribe` tells when it opens or closes. */
  find = (id: PageId) => this.pages.get(id);
  hasUnsaved = () => this.busy.size > 0 || this.tables.hasUnsaved() || [...this.pages.values()].some((p) => p.hasUnsaved());
  setBusy = (key: string, on: boolean) => void (on ? this.busy.add(key) : this.busy.delete(key));
  async save(): Promise<boolean> {
    const saving = (async () => {
      const all = await Promise.all([this.tables.flush(), ...[...this.pages.values()].map((p) => p.flush())]);
      return all.every(Boolean) && !this.busy.size;
    })();
    this.saving = saving;
    try {
      return await saving;
    } finally {
      if (this.saving === saving) this.saving = undefined;
    }
  }
  tryNow = () => {
    this.live?.tryNow();
    this.tables.tryNow();
    this.pages.forEach((p) => p.tryNow());
  };
  /** The menu was read again. */
  read(pages: ReadonlyMap<PageId, PageInfo>) {
    for (const p of this.pages.values()) {
      const info = pages.get(p.id);
      if (info) p.title.theirs(info);
      // Deleted or brought back.
      if (!info !== p.state.gone) p.news();
    }
  }
  private news(n: News) {
    if (n === "StillHere") return;
    this.tables.news(n);
    if (n === "Ready" || n === "LoadAgain") {
      this.pages.forEach((p) => p.news());
      return this.o.onNews(["start", "trash", "links", "versions", "found", "database", "rows"]);
    }
    if (n === "Tree") return this.o.onNews(["start", "trash", "links", "found"]);
    if ("Page" in n) {
      this.pages.get(n.Page.id)?.news(n.Page.blocks);
      this.o.onNews(["links", "versions", "found"]);
    } else if ("Database" in n) {
      for (const p of this.pages.values()) if (p.state.page?.database === n.Database.id) p.rowNews();
      this.o.onNews(["database", "rows"]);
    } else if ("Rows" in n) {
      for (const id of n.Rows.ids) this.pages.get(id)?.rowNews();
      this.o.onNews(["rows", "found"]);
    }
  }
  /** A page tells that it has changed. */
  changed(page: OpenPage) {
    if (!page.users && !page.hasUnsaved() && this.pages.get(page.id) === page) {
      this.pages.delete(page.id);
      page.end();
      this.tell();
    }
    this.look();
  }
  private look() {
    const all = [...this.pages.values()].filter((p) => p.title);
    const named = new Map(all.filter((p) => p.title.hasUnsaved()).map((p) => [p.id, p.title.now]));
    const waiting = all.filter((p) => !p.users && p.state.status === "unsaved").map((p) => ({ id: p.id, title: p.title.now.title }));
    const old = this.state;
    const sameNamed = named.size === old.named.size && [...named].every(([id, n]) => old.named.get(id) === n);
    const sameWaiting = waiting.length === old.waiting.length && waiting.every((w, i) => w.id === old.waiting[i]!.id);
    if (!sameNamed || !sameWaiting) this.set({ named: sameNamed ? old.named : named, waiting: sameWaiting ? old.waiting : waiting });
  }
  private set(part: Partial<PagesState>) {
    if (Object.entries(part).every(([k, v]) => this.state[k as keyof PagesState] === v)) return;
    this.state = { ...this.state, ...part };
    this.tell();
  }
  private tell() {
    this.listeners.forEach((l) => l());
  }
}
/** Of the space that is shown. */
let now: OpenPages | undefined;
export const setNow = (pages: OpenPages) => ((now = pages), () => void (now === pages && (now = undefined)));
/** Whether something was written that is only on this page. Ask before it goes away. */
export const hasUnsaved = () => !!now?.hasUnsaved();
/** Saves it. Gives false if that did not work. */
export const save = async () => (await now?.save()) ?? true;

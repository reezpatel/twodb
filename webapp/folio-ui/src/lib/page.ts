import { today } from "./rows.ts";
import { codeOf, messageOf, newId } from "@twodb/app-kit/lib";
import { cleanBlock, emptyLine, isEmptyBlock, sameBlock, type PageBlock, type Touched } from "@twodb/blocks/page";
import type { BlockChange, BlockInfo, PageText } from "../api/folio.ts";
import type { Host } from "../host.ts";
import { decide } from "./decide.ts";
import { compare, placed } from "./order.ts";

/** Where the text is written: the editor, or only memory after the page was left. */
export interface Editing {
  read(): PageBlock[];
  /** Shows these instead. What did not change keeps its cursor and its undo. */
  show(blocks: PageBlock[]): void;
}
/** A block as the server had it the last time. */
interface Saved {
  block: PageBlock;
  place: string;
  version: number;
}
/** Somebody else changed what was being written here. Without `theirs`, they deleted it. */
export interface Conflict {
  theirs?: PageBlock;
  by?: string;
}
export type Answer = "mine" | "theirs" | "both";
export interface PageState {
  /** `unsaved`: it was tried and did not work, or waits for an answer. */
  status: "saved" | "saving" | "unsaved";
  /** Why it is not saved, for the user. */
  reason?: string;
  offline: boolean;
  /** The page was deleted, or its space was. What is written here stays until it is left. */
  gone: boolean;
  /** By the id of the block. */
  conflicts: ReadonlyMap<string, Conflict>;
  /** Blocks that the server does not take, and why. They are tried again once they are changed. */
  refused: ReadonlyMap<string, string>;
  /** Of the pages that are linked to. */
  titles: Record<string, string>;
}
export interface PageOptions {
  host: Host;
  text: PageText;
  /** An error that nobody else sees, such as the end of the session. */
  onError?: (e: unknown) => void;
  /** Something that the user should know, once. */
  onNotice?: (text: string) => void;
  /** It was read again. */
  onText?: (text: PageText) => void;
  /** Milliseconds; shorter in tests. */
  pause?: number;
  most?: number;
  retry?: number;
}
interface Group {
  ids: string[];
  changes: BlockChange[];
}
/** So many changes go in one request, unless they belong together. */
const AT_ONCE = 200;
/** So long a request without an answer may still arrive. */
const LATE = 60_000;
const NOBODY = "00000000000000000000000000";
const toBlock = (b: BlockInfo): PageBlock => cleanBlock({ id: b.id, kind: b.kind, depth: b.depth, content: b.content });
const byPlace = (a: { place: string; id: string }, b: { place: string; id: string }) => compare(a.place, b.place) || compare(a.id, b.id);
/** The blocks in their order. A page without any has an empty line. */
export function blocksOf(blocks: BlockInfo[]): PageBlock[] {
  const all = blocks.toSorted(byPlace).map(toBlock);
  return all.length ? all : [emptyLine(newId())];
}

/**
 * Saves one page while it is written, and brings in what others write. For each block it knows what the server had last; what
 * differs from that is one's own and is never overwritten without a question. Without React and without the browser.
 */
export class PageStore {
  state: PageState;
  readonly page: string;
  private o: PageOptions;
  private editing: Editing;
  private saved = new Map<string, Saved>();
  /** Places of blocks that the server does not know yet, or not there. */
  private places = new Map<string, string>();
  /** Blocks that may differ from `saved`. */
  private dirty = new Set<string>();
  /** The order of the editor may be another one than that of the places. */
  private ordered = false;
  /** Blocks between which text has gone, so they are only saved together. */
  private together: Set<string>[] = [];
  private unsure = new Map<string, { blocks: (PageBlock | undefined)[]; until: number }>();
  /** Has to be read before anything else, as something may have been missed. */
  private stale = false;
  /** When the first change was made that is not on its way yet. */
  private first = 0;
  private more = false;
  private failed = 0;
  private work: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private later: ReturnType<typeof setTimeout> | undefined;
  /** News of one's own saves that are still to come. */
  private expected: { ids: Set<string>; until: number }[] = [];
  private listeners = new Set<() => void>();
  private ended = false;

  constructor(options: PageOptions) {
    const { page, blocks, titles } = options.text;
    this.o = options;
    this.page = page.id;
    this.state = { status: "saved", offline: false, gone: false, conflicts: new Map(), refused: new Map(), titles };
    for (const b of blocks) this.saved.set(b.id, { block: toBlock(b), place: b.place, version: b.version });
    this.editing = memory(blocksOf(blocks));
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;
  /** What is written now, for an editor that starts. */
  blocks = () => this.editing.read();
  /** From now on this editor shows the page. After the function that this gives, only memory does, and saving goes on. */
  edit(editing: Editing): () => void {
    this.editing = editing;
    return () => {
      if (this.editing === editing) this.editing = memory(editing.read());
    };
  }

  //== What the user does
  /** Called after each change in the editor. `order`: blocks were moved. */
  changed(t: Touched, order: boolean) {
    for (const id of [...t.added, ...t.edited, ...t.deleted]) this.dirty.add(id);
    if (order || t.added.length || t.deleted.length) this.ordered = true;
    if (t.together.length > 1) this.link(t.together);
    const { conflicts, refused } = this.state;
    if (refused.size && [...t.edited, ...t.deleted].some((id) => refused.has(id))) this.set({ refused: without(refused, [...t.edited, ...t.deleted]) });
    for (const id of t.deleted) {
      const c = conflicts.get(id);
      if (!c) continue;
      this.set({ conflicts: without(this.state.conflicts, [id]) });
      // Deleting one's own version is no answer about the other one, so that one is shown.
      if (c.theirs) this.saved.delete(id), (this.stale = true);
    }
    const now = Date.now();
    this.first ||= now;
    // Nobody types while it is offline just to try it more often.
    if (!this.failed) this.soon(this.pause());
    this.show();
  }
  private pause() {
    return this.first ? Math.max(0, Math.min(this.o.pause ?? 600, this.first + (this.o.most ?? 3000) - Date.now())) : 0;
  }
  private link(ids: Iterable<string>) {
    const all = new Set(ids);
    const others = this.together.filter((g) => {
      if (![...g].some((id) => all.has(id))) return true;
      g.forEach((id) => all.add(id));
      return false;
    });
    this.together = [...others, all];
  }
  /** The user has decided between two versions. */
  answer(id: string, a: Answer) {
    const c = this.state.conflicts.get(id);
    if (!c) return;
    this.set({ conflicts: without(this.state.conflicts, [id]) });
    const now = this.editing.read();
    const i = now.findIndex((b) => b.id === id);
    this.dirty.add(id);
    if (i >= 0 && a !== "mine" && (a === "theirs" || c.theirs)) {
      const [mine] = now.splice(i, 1, ...(c.theirs ? [c.theirs] : []));
      if (a === "both") {
        const copy = { ...mine!, id: newId() };
        now.splice(i + 1, 0, copy);
        this.dirty.add(copy.id);
        this.ordered = true;
      }
      this.editing.show(now.length ? now : [emptyLine(newId())]);
    }
    this.first ||= Date.now();
    this.soon(0);
    this.show();
  }

  //== What others do
  /** Something on this page has changed. Without `ids`, anything may have. */
  news(ids?: string[]) {
    const now = Date.now();
    this.expected = this.expected.filter((e) => e.until > now);
    const own = ids ? this.expected.findIndex((e) => ids.every((id) => e.ids.has(id))) : -1;
    if (own < 0) {
      this.stale = true;
      return this.soon(0);
    }
    this.expected.splice(own, 1);
    // Somebody else may have written the same blocks at the same moment.
    clearTimeout(this.later);
    this.later = setTimeout(() => this.news(), (this.o.pause ?? 600) * 10);
  }
  /** The network may be back. */
  tryNow = () => {
    if (this.hasUnsaved() || this.stale) this.soon(0);
  };

  //== Saving
  /** Something would be lost if this went away. */
  hasUnsaved = () => this.isOpen() || this.waits();
  private isOpen = () => this.dirty.size > 0 || this.ordered;
  private waits = () => this.state.conflicts.size + this.state.refused.size > 0;
  /** Saves now. Says whether everything is saved. */
  async flush(): Promise<boolean> {
    // The first one may be a save that does not have everything yet.
    for (let i = 0; i < 20 && this.isOpen(); i++) {
      const was = this.failed;
      await this.run();
      if (this.failed > was || (this.waits() && !this.first && !this.more)) break;
    }
    return !this.hasUnsaved();
  }
  /** Stops, and gives up what is not saved. */
  end() {
    this.ended = true;
    clearTimeout(this.timer);
    clearTimeout(this.later);
    this.listeners.clear();
  }
  private soon(ms: number) {
    clearTimeout(this.timer);
    if (!this.ended) this.timer = setTimeout(() => void this.run(), ms);
  }
  private set(part: Partial<PageState>) {
    this.state = { ...this.state, ...part };
    this.listeners.forEach((l) => l());
  }
  /** Brings the line at the top up to date. */
  private show(more: Partial<PageState> = {}) {
    const s = { ...this.state, ...more };
    const waits = s.conflicts.size + s.refused.size > 0;
    const status = waits || (this.isOpen() && this.failed) ? "unsaved" : this.isOpen() ? "saving" : "saved";
    const reason = s.conflicts.size ? "Somebody else has changed the same" : s.refused.size ? [...s.refused.values()][0] : status === "unsaved" ? s.reason : undefined;
    if (status !== this.state.status || reason !== this.state.reason || Object.keys(more).length) this.set({ ...more, status, reason });
  }
  /** One thing at a time: reading and saving never overtake each other. */
  private run(): Promise<void> {
    clearTimeout(this.timer);
    return (this.work ??= this.turn().finally(() => {
      this.work = undefined;
      if (this.ended) return;
      if (this.failed) this.soon(Math.min((this.o.retry ?? 1000) * 2 ** Math.min(this.failed - 1, 5), 20_000) * (0.8 + Math.random() * 0.4));
      else if (this.more || this.stale) this.soon(0);
      // What was typed meanwhile.
      else if (this.first) this.soon(this.pause());
      this.show();
    }));
  }
  private async turn() {
    try {
      for (let i = 0; i < 4; i++) {
        if (this.stale) {
          this.stale = false;
          const text = await this.o.host.call("folio.page.get", { id: this.page, today: today() });
          if (this.ended) return;
          this.merge(text);
        }
        const groups = this.difference();
        if (groups.length) await this.write(groups);
        if (this.ended) return;
        // Somebody else was faster: read, and try once more with that.
        if (!this.stale) break;
      }
      this.failed = 0;
      this.show({ offline: false, gone: false, reason: undefined });
    } catch (e) {
      if (this.ended) return;
      this.failed++;
      // A save may have arrived all the same.
      this.stale = true;
      const offline = codeOf(e) === "offline";
      this.show({ offline, gone: codeOf(e) === "folio.not_found", reason: offline ? "No connection" : messageOf(e) });
      if (!offline) this.o.onError?.(e);
    }
  }

  private placeOf = (id: string) => this.places.get(id) ?? this.saved.get(id)?.place;
  /** Gives a place to what is new or was moved, in the order of the editor. */
  private place(now: PageBlock[]) {
    const some = this.ordered || [...this.dirty].some((id) => this.placeOf(id) === undefined);
    if (!some) return;
    for (const [id, place] of placed(now.map((b) => b.id), this.placeOf)) this.places.set(id, place), this.dirty.add(id);
    this.ordered = false;
  }
  private forget(id: string) {
    this.dirty.delete(id);
    this.places.delete(id);
  }
  /** What the server does not have yet. What waits for an answer is left out, with all that belongs to it. */
  private difference(): Group[] {
    this.first = 0;
    this.more = false;
    if (!this.isOpen()) return [];
    const now = this.editing.read();
    const mine = new Map(now.map((b) => [b.id, b]));
    this.place(now);
    const changes = new Map<string, BlockChange[]>();
    for (const id of [...this.dirty]) {
      const all = this.changesOf(id, mine.get(id));
      if (all.length) changes.set(id, all);
      else if (!this.state.conflicts.has(id)) this.forget(id);
    }
    this.together = this.together.filter((g) => [...g].some((id) => changes.has(id)));
    const linked = new Set(this.together.flatMap((g) => [...g]));
    const groups = [...this.together.map((g) => [...g]), ...[...changes.keys()].filter((id) => !linked.has(id)).map((id) => [id])];
    const out: Group[] = [];
    let count = 0;
    for (const ids of groups) {
      if (ids.some((id) => this.state.conflicts.has(id) || this.state.refused.has(id))) continue;
      const list = ids.flatMap((id) => changes.get(id) ?? []);
      if (count && count + list.length > AT_ONCE) {
        this.more = true;
        break;
      }
      count += list.length;
      out.push({ ids, changes: list });
    }
    return out;
  }
  private changesOf(id: string, mine: PageBlock | undefined): BlockChange[] {
    const was = this.saved.get(id);
    if (!mine) return was ? [{ Delete: { id, version: was.version } }] : [];
    const place = this.placeOf(id)!;
    const { kind, depth, content } = mine;
    if (!was) return [{ Add: { block: { id, kind, depth, content, place, version: 0, edited_by: NOBODY } } }];
    return [...(sameBlock(mine, was.block) ? [] : [{ Edit: { id, version: was.version, kind, depth, content } }]), ...(place === was.place ? [] : [{ Move: { id, place } }])];
  }

  private async write(groups: Group[]) {
    // From here on, text that goes from one block into another belongs to the next save.
    const links = this.together.filter((g) => groups.some((x) => x.ids.some((id) => g.has(id))));
    this.together = this.together.filter((g) => !links.includes(g));
    const again = (g: Group) => links.filter((l) => g.ids.some((id) => l.has(id))).forEach((l) => this.link(l));
    const blocks = groups.flatMap((g) => g.changes).flatMap((c): [string, PageBlock | undefined][] => ("Add" in c ? [[idOf(c), toBlock(c.Add.block)]] : "Edit" in c ? [[idOf(c), cleanBlock(c.Edit)]] : "Delete" in c ? [[idOf(c), undefined]] : []));
    const expected = { ids: new Set(groups.flatMap((g) => g.ids)), until: Date.now() + 30_000 };
    this.expected.push(expected);
    let answers;
    try {
      answers = await this.o.host.call("folio.page.write", { page: this.page, groups: groups.map((g) => g.changes) });
    } catch (e) {
      const until = Date.now() + LATE;
      for (const [id, b] of blocks) this.unsure.set(id, { blocks: [...(this.unsure.get(id)?.blocks ?? []).slice(-4), b], until });
      groups.forEach(again);
      throw e;
    }
    if (this.ended) return;
    const mine = new Map(this.editing.read().map((b) => [b.id, b]));
    const refused = new Map(this.state.refused);
    let saved = false;
    groups.forEach((g, i) => {
      const a = answers[i];
      if (a && "Saved" in a) {
        saved = true;
        const versions = new Map(a.Saved.versions as [string, number][]);
        for (const c of g.changes) this.confirm(c, versions);
        for (const id of g.ids) {
          this.unsure.delete(id);
          if (!this.changesOf(id, mine.get(id)).length) this.forget(id);
        }
        return;
      }
      again(g);
      if (a && "Refused" in a) g.changes.forEach((c) => refused.set(idOf(c), a.Refused.message));
      // What the others have is read as a whole, so there is only one way to bring it together.
      else this.stale = true;
    });
    if (!saved) this.expected = this.expected.filter((e) => e !== expected);
    if (refused.size !== this.state.refused.size) this.set({ refused });
  }
  /** The server has made this change. */
  private confirm(c: BlockChange, versions: Map<string, number>) {
    const id = idOf(c);
    const was = this.saved.get(id);
    if ("Add" in c) this.saved.set(id, { block: toBlock(c.Add.block), place: c.Add.block.place, version: versions.get(id) ?? 1 });
    else if ("Delete" in c) this.saved.delete(id);
    else if (was && "Move" in c) {
      this.saved.set(id, { ...was, place: c.Move.place });
      // Moving works with any version. If the text is newer than the one known here, its version must not be taken without it.
      if ((versions.get(id) ?? was.version) !== was.version) this.stale = true;
    }
    else if (was && "Edit" in c) this.saved.set(id, { ...was, block: cleanBlock(c.Edit), version: versions.get(id) ?? was.version + 1 });
  }

  /** Brings the page as the server has it now together with what is only here. */
  private merge(text: PageText) {
    this.o.onText?.(text);
    const now = this.editing.read();
    this.place(now);
    const mine = new Map(now.map((b) => [b.id, b]));
    const there = new Map(text.blocks.map((b) => [b.id as string, b]));
    const conflicts = new Map(this.state.conflicts);
    const out: { id: string; place: string; block: PageBlock }[] = [];
    let back = false;
    for (const id of new Set([...there.keys(), ...mine.keys(), ...this.saved.keys()])) {
      const [here, was, info] = [mine.get(id), this.saved.get(id), there.get(id)];
      const theirs = info && toBlock(info);
      const unsure = this.unsure.get(id);
      // The empty line of an empty page, which nobody has touched.
      if (here && !was && !info && !this.dirty.has(id) && !conflicts.has(id) && isEmptyBlock(here)) continue;
      const d = decide({ mine: here, base: was?.block, theirs, unsure: unsure && unsure.until > Date.now() ? unsure.blocks : [], asked: conflicts.has(id) });
      back ||= !!d.back;
      if (d.ask) {
        const old = conflicts.get(id);
        if (!old || (old.theirs && theirs ? !sameBlock(old.theirs, theirs) : old.theirs !== theirs)) conflicts.set(id, { theirs, by: info?.edited_by });
        // Its place is only known here from now on.
        if (!info && !this.places.has(id)) this.places.set(id, was?.place ?? this.placeOf(id)!);
      } else conflicts.delete(id);
      // With a new version, nothing that was sent for the old one can arrive any more. The same text again is then by somebody else.
      if (info?.version !== was?.version) this.unsure.delete(id);
      if (info) this.saved.set(id, { block: theirs!, place: info.place, version: info.version });
      else this.saved.delete(id);
      if (!d.show && !info) this.forget(id);
      else this.dirty.add(id);
      if (d.show) out.push({ id, place: this.placeOf(id)!, block: d.show });
    }
    if (!out.length) out.push({ id: "", place: "", block: now.length === 1 && isEmptyBlock(now[0]!) && !there.has(now[0]!.id) && !this.dirty.has(now[0]!.id) ? now[0]! : emptyLine(newId()) });
    const blocks = out.sort(byPlace).map((x) => x.block);
    // Only what differs is still to be saved.
    const shown = new Map(blocks.map((b) => [b.id, b]));
    for (const id of [...this.dirty]) if (!conflicts.has(id) && !this.changesOf(id, shown.get(id)).length) this.forget(id);
    if (blocks.length !== now.length || blocks.some((b, i) => b.id !== now[i]!.id || !sameBlock(b, now[i]!))) this.editing.show(blocks);
    this.show({ titles: text.titles, conflicts });
    if (back) this.o.onNotice?.("Somebody else has just written in what you deleted, so it is still there.");
  }
}
const idOf = (c: BlockChange): string => ("Add" in c ? c.Add.block.id : "Edit" in c ? c.Edit.id : "Move" in c ? c.Move.id : c.Delete.id);
function without<V>(map: ReadonlyMap<string, V>, ids: string[]): Map<string, V> {
  const next = new Map(map);
  ids.forEach((id) => next.delete(id));
  return next;
}
function memory(blocks: PageBlock[]): Editing {
  return { read: () => [...blocks], show: (next) => void (blocks = next) };
}

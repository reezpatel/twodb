import { codeOf, messageOf } from "@twodb/app-kit/lib";
import type { Cell, NewRow, RowEdit, RowInfo } from "../api/folio.ts";
import type { Host } from "../host.ts";
import { sameCell } from "./cells.ts";
import { RowList, today, type Asked } from "./rows.ts";

/** Something that shows rows. */
export interface Follower {
  patch: (rows: readonly RowInfo[]) => void;
  remove: (ids: ReadonlySet<string>) => void;
  refresh: () => void;
  /** Waits for it. */
  reread?: () => Promise<void>;
  end: () => void;
}

export interface Change {
  row: string;
  column: string;
  /** What the user saw before. */
  from?: Cell | null;
  to?: Cell | null;
}
/** Somebody else changed the same cell. Without `theirs`, they emptied it. */
export interface CellConflict {
  row: string;
  column: string;
  mine?: Cell;
  theirs?: Cell;
}
interface Job {
  add: NewRow[];
  changes: Change[];
  places: Map<string, string>;
  done: (saved: boolean) => void;
}
export interface TableState {
  /** Changes on their way. */
  open: number;
  /** Why it does not go on: there is no connection. */
  waiting: boolean;
  conflicts: readonly CellConflict[];
  /** Counts up whenever something is shown differently. */
  at: number;
}
export interface TableOptions {
  host: Host;
  database: string;
  onError?: (e: unknown) => void;
  /** Something the user should know. */
  onNotice: (text: string, wrong?: boolean) => void;
  /** Rows as the server has them after saving. */
  onRows?: (rows: RowInfo[]) => void;
  retry?: number;
  pause?: number;
}
/** The server takes no more rows at once. */
export const AT_ONCE = 500;
const keyOf = (row: string, column: string) => `${row} ${column}`;

/**
 * What is done with the rows of one database, on all screens that show them. Changes are shown at once and saved one after the other. If
 * somebody else was faster in the same cell, both values stay until the user has chosen. Without React.
 */
export class Table {
  state: TableState = { open: 0, waiting: false, conflicts: [], at: 0 };
  readonly id: string;
  readonly o: TableOptions;
  /** Names of files, and titles of linked rows. */
  titles: Record<string, string> = {};
  private lists = new Set<Follower>();
  private line: Job[] = [];
  private work: Promise<void> | undefined;
  /** Cells that differ from the server's, with the value that is shown. */
  private mine = new Map<string, Map<string, Cell | undefined>>();
  private merged = new WeakMap<RowInfo, { at: number; row: RowInfo }>();
  /** When the cells of a row were changed here the last time. */
  private touched = new Map<string, number>();
  private saves = 0;
  private wake: (() => void) | undefined;
  private soon: ReturnType<typeof setTimeout> | undefined;
  private ended = false;
  private listeners = new Set<() => void>();
  constructor(o: TableOptions) {
    this.o = o;
    this.id = o.database;
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;
  hasUnsaved = () => this.line.length > 0 || this.state.conflicts.length > 0;

  list(asked: Omit<Asked, "database">, size?: number): RowList {
    const { host, onError } = this.o;
    const l = new RowList({
      host, asked: { ...asked, database: this.id }, size, onError, saves: () => this.saves,
      onTitles: this.know,
    });
    this.lists.add(l);
    return l;
  }
  follow(f: Follower) {
    this.lists.add(f);
    return () => this.forget(f);
  }
  /** Names that somebody has found out. */
  know = (titles: Record<string, string>) => {
    if (Object.entries(titles).every(([k, v]) => this.titles[k] === v)) return;
    this.titles = { ...this.titles, ...titles };
    this.set({});
  };
  /** Draws again. */
  touch = () => this.set({});
  forget(l: Follower) {
    l.end();
    this.lists.delete(l);
  }
  /** Others have changed something. Many news at once are one. */
  news = () => {
    this.soon ??= setTimeout(() => {
      this.soon = undefined;
      this.lists.forEach((l) => l.refresh());
    }, this.o.pause ?? 150);
  };
  /** After the columns were changed from here: until then, the cells have values of the old type. */
  reread = async () => void (await Promise.all([...this.lists].map((l) => l.reread?.() ?? l.refresh())));
  /** The row with what is not saved yet. The same object as long as nothing changes. */
  shown = (row: RowInfo): RowInfo => {
    const own = this.mine.get(row.id);
    if (!own?.size) return row;
    const at = this.touched.get(row.id) ?? 0;
    const old = this.merged.get(row);
    if (old?.at === at) return old.row;
    const cells = { ...row.cells };
    for (const [c, v] of own) v ? (cells[c] = v) : delete cells[c];
    const next = { ...row, cells };
    this.merged.set(row, { at, row: next });
    return next;
  };
  conflictOf = (row: string, column: string) => this.state.conflicts.find((c) => c.row === row && c.column === column);

  /** Saves these cells. Gives whether it worked; the user was told if not. */
  save(changes: Change[], places: ReadonlyMap<string, string> = new Map()): Promise<boolean> {
    const real = changes.filter((c) => !sameCell(c.from, c.to));
    if (!real.length && !places.size) return Promise.resolve(true);
    // A conflict about a cell that is written anew is answered by that.
    const again = new Set(real.map((c) => keyOf(c.row, c.column)));
    const from = new Map(this.state.conflicts.filter((c) => again.has(keyOf(c.row, c.column))).map((c) => [keyOf(c.row, c.column), c.theirs]));
    if (from.size) this.set({ conflicts: this.state.conflicts.filter((c) => !again.has(keyOf(c.row, c.column))) });
    const all = real.map((c) => (from.has(keyOf(c.row, c.column)) ? { ...c, from: from.get(keyOf(c.row, c.column)) } : c));
    for (const c of all) this.put(c.row, c.column, c.to ?? undefined);
    const rows = [...new Set([...all.map((c) => c.row), ...places.keys()])];
    const parts: Promise<boolean>[] = [];
    for (let i = 0; i < rows.length; i += AT_ONCE) {
      const some = new Set(rows.slice(i, i + AT_ONCE));
      parts.push(this.queue({ add: [], changes: all.filter((c) => some.has(c.row)), places: new Map([...places].filter(([id]) => some.has(id))) }));
    }
    return Promise.all(parts).then((p) => p.every(Boolean));
  }
  add(rows: NewRow[], changes: Change[] = []): Promise<boolean> {
    const real = changes.filter((c) => !sameCell(c.from, c.to));
    for (const c of real) this.put(c.row, c.column, c.to ?? undefined);
    // Together, so that all of it is saved or nothing, as far as the server takes it at once.
    const ids = new Set(real.map((c) => c.row));
    if (rows.length + ids.size <= AT_ONCE) return this.queue({ add: rows, changes: real, places: new Map() });
    const parts = Array.from({ length: Math.ceil(rows.length / AT_ONCE) }, (_, i) => this.queue({ add: rows.slice(i * AT_ONCE, (i + 1) * AT_ONCE), changes: [], places: new Map() }));
    return Promise.all([this.save(real), ...parts]).then((p) => p.every(Boolean));
  }
  answer(c: CellConflict, which: "mine" | "theirs") {
    this.set({ conflicts: this.state.conflicts.filter((x) => x !== c) });
    if (which === "mine") void this.save([{ row: c.row, column: c.column, from: c.theirs, to: c.mine }]);
    else this.drop(c.row, c.column), this.set({});
  }
  patch(rows: readonly RowInfo[]) {
    this.lists.forEach((l) => l.patch(rows));
  }
  remove(ids: Iterable<string>) {
    const all = new Set(ids);
    this.lists.forEach((l) => l.remove(all));
  }
  tryNow = () => this.wake?.();
  /** Waits until everything is saved or cannot be. */
  async flush(): Promise<boolean> {
    if (this.line.length) this.wake?.();
    // Without a connection there is no use in waiting.
    while (this.work && !this.state.waiting) await Promise.race([this.work, new Promise((ok) => setTimeout(ok, 50))]);
    return !this.hasUnsaved();
  }
  end() {
    this.ended = true;
    clearTimeout(this.soon);
    this.wake?.();
    this.lists.forEach((l) => l.end());
  }

  private queue(job: Omit<Job, "done">): Promise<boolean> {
    return new Promise((done) => {
      this.line.push({ ...job, done });
      this.set({ open: this.line.length });
      this.run();
    });
  }
  private run() {
    this.work ??= this.turn().finally(() => {
      this.work = undefined;
      // Somebody who was told that it is saved has gone on at once.
      if (this.line.length && !this.ended) this.run();
    });
  }
  private async turn() {
    // What follows in the same moment is in line, too.
    await Promise.resolve();
    let wait = this.o.retry ?? 1000;
    while (this.line.length && !this.ended) {
      const job = this.line[0]!;
      const edit = new Map<string, RowEdit>();
      const of = (id: string) => edit.get(id) ?? (edit.set(id, { id, place: null, cells: {} }), edit.get(id)!);
      for (const c of job.changes) of(c.row).cells[c.column] = { from: c.from ?? null, to: c.to ?? null };
      for (const [id, place] of job.places) of(id).place = place;
      let end: boolean | undefined;
      try {
        const answer = job.add.length || edit.size ? await this.o.host.call("folio.row.save", { database: this.id, add: job.add, edit: [...edit.values()], today: today() }) : { Saved: { rows: [] } };
        this.saves++;
        wait = this.o.retry ?? 1000;
        if ("Saved" in answer) {
          this.patch(answer.Saved.rows);
          this.o.onRows?.(answer.Saved.rows);
          end = true;
        } else end = this.collide(job, answer.Conflict.now);
      } catch (e) {
        // Nothing is wrong with it, so it waits.
        if ((codeOf(e) === "offline" || codeOf(e) === "too_many_requests") && !this.ended) {
          this.set({ waiting: true });
          await new Promise<void>((ok) => {
            const t = setTimeout(ok, wait);
            this.wake = () => (clearTimeout(t), ok());
          });
          this.wake = undefined;
          wait = Math.min(wait * 2, 20_000);
          continue;
        }
        this.o.onError?.(e);
        this.o.onNotice(`Not saved: ${messageOf(e)}`, true);
        this.saves++;
        end = false;
        this.remove(job.add.map((a) => a.id));
      }
      this.set({ waiting: false });
      if (end === undefined) continue;
      this.line.shift();
      const later = new Set(this.line.flatMap((j) => j.changes.map((c) => keyOf(c.row, c.column))));
      for (const c of job.changes) if (!later.has(keyOf(c.row, c.column)) && !this.conflictOf(c.row, c.column)) this.drop(c.row, c.column);
      this.set({ open: this.line.length });
      job.done(end);
    }
  }
  /** Nothing was saved. What nobody else has touched is sent again, for the rest the user is asked. */
  private collide(job: Job, now: RowInfo[]): boolean | undefined {
    const rows = new Map(now.map((r) => [r.id as string, r]));
    const asks: CellConflict[] = [];
    const left: Change[] = [];
    let gone = 0;
    for (const c of job.changes) {
      const row = rows.get(c.row);
      const theirs = row?.cells[c.column];
      if (!row) gone++, this.drop(c.row, c.column);
      else if (sameCell(theirs, c.to)) this.drop(c.row, c.column);
      // As the server has it, so that it is not refused again.
      else if (sameCell(theirs, c.from)) left.push({ ...c, from: theirs });
      else asks.push({ row: c.row, column: c.column, mine: this.mine.get(c.row)?.get(c.column), theirs });
    }
    for (const id of [...job.places.keys()]) if (!rows.has(id)) job.places.delete(id), gone++;
    this.patch(now);
    this.o.onRows?.(now);
    if (gone) this.o.onNotice("Somebody else has just deleted a row that you changed.", true);
    const known = new Set(asks.map((a) => keyOf(a.row, a.column)));
    if (asks.length) this.set({ conflicts: [...this.state.conflicts.filter((c) => !known.has(keyOf(c.row, c.column))), ...asks] });
    job.changes = left;
    if (left.length || job.places.size || job.add.length) return undefined;
    return !asks.length && !gone;
  }
  private put(row: string, column: string, value: Cell | undefined) {
    if (!this.mine.has(row)) this.mine.set(row, new Map());
    this.mine.get(row)!.set(column, value);
    this.touched.set(row, (this.touched.get(row) ?? 0) + 1);
    this.set({});
  }
  private drop(row: string, column: string) {
    const all = this.mine.get(row);
    if (!all?.delete(column)) return;
    this.touched.set(row, (this.touched.get(row) ?? 0) + 1);
    if (!all.size) this.mine.delete(row);
  }
  private set(part: Partial<TableState>) {
    this.state = { ...this.state, ...part, at: this.state.at + 1 };
    this.listeners.forEach((l) => l());
  }
}

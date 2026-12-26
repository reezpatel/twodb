import type { Cell, Filter, Group, RowInfo, RowPage, Sort } from "../api/folio.ts";
import type { Host } from "../host.ts";

/** What a list asks for. */
export interface Asked {
  database: string;
  filter?: Filter | null;
  sort: Sort[];
  group?: [Group, Cell | null] | null;
  typed?: string | null;
  trashed?: boolean;
}
export interface ListState {
  rows: readonly RowInfo[];
  /** There are others that are not here yet. */
  more: boolean;
  /** Nothing was read so far. */
  fresh: boolean;
  error?: unknown;
}
/** Some rows that were read at once. */
interface Piece {
  after: string | null;
  rows: RowInfo[];
  next: string | null;
  /** May be another one on the server by now. */
  stale: boolean;
}
export interface RowListOptions {
  host: Host;
  asked: Asked;
  /** So many rows at once, at most 200. */
  size?: number;
  /** Tells how often something was saved from here, so that an older answer is not taken for the newest. */
  saves?: () => number;
  onTitles?: (titles: Record<string, string>) => void;
  onError?: (e: unknown) => void;
}
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
/** The day here, with the time zone, as the server wants it. */
export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${zone()}`;
}
export const thisDay = () => today().slice(0, 10);

/**
 * The rows of one list, read page by page. When others change something, only the pages that are seen are read again, each from where the
 * page before it ends. So 100,000 rows can be here, nothing is missing between two pages, and the place in the list stays.
 */
export class RowList {
  state: ListState = { rows: [], more: true, fresh: true };
  readonly o: RowListOptions;
  private pieces: Piece[] = [];
  private listeners = new Set<() => void>();
  /** Rows that stay where they are, also if they do not fit any more, as somebody is working on them. */
  private kept = new Map<string, { row: RowInfo; after?: string; leaving?: boolean }>();
  private seen?: ReadonlySet<string>;
  private wanted = false;
  private work: Promise<void> | undefined;
  private ended = false;
  /** Counts what others changed, so that what was read before that is not taken for the newest. */
  private changes = 0;
  constructor(o: RowListOptions) {
    this.o = o;
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;

  loadMore = () => {
    const last = this.pieces.at(-1);
    if (last && !last.next && !this.state.error) return;
    this.wanted = true;
    void this.run();
  };
  /** Which rows are on the screen. Without this, all of them count. */
  see = (ids: Iterable<string>) => {
    this.seen = new Set(ids);
    if (this.pieces.some((p) => p.stale)) void this.run();
  };
  /** Something may have changed. */
  refresh = () => {
    this.changes++;
    if (!this.pieces.length) return;
    this.pieces.forEach((p) => (p.stale = true));
    void this.run();
  };
  /** The same, and waits until what is seen is there. */
  reread = async () => {
    this.refresh();
    await this.work;
  };
  /** The row with the keyboard stays until the user goes on. */
  hold(id: string | undefined) {
    const old = [...this.kept].filter(([k, v]) => k !== id && !v.leaving);
    if (id && this.kept.has(id)) this.kept.get(id)!.leaving = false;
    else if (id) {
      const i = this.state.rows.findIndex((r) => r.id === id);
      if (i >= 0) this.kept.set(id, { row: this.state.rows[i]!, after: this.state.rows[i - 1]?.id });
    }
    if (!old.length) return;
    old.forEach(([, v]) => (v.leaving = true));
    this.refresh();
  }
  /** A new row, shown before the server knows it. */
  insert(row: RowInfo, after?: string) {
    this.kept.set(row.id, { row, after });
    this.show();
  }
  /** The same for one that goes somewhere else, or comes from another list. */
  put(row: RowInfo, after?: string) {
    this.kept.delete(row.id);
    for (const p of this.pieces) p.rows = p.rows.filter((r) => r.id !== row.id);
    this.state = { ...this.state, rows: this.state.rows.filter((r) => r.id !== row.id) };
    this.insert(row, after);
  }
  /** Reads until so many rows are here, or all. */
  async upTo(count: number) {
    while (!this.ended && this.state.more && !this.state.error && this.state.rows.length < count) {
      this.loadMore();
      await (this.work ?? Promise.resolve());
    }
  }
  /** Rows as the server has them now. */
  patch(rows: readonly RowInfo[]) {
    const all = new Map(rows.map((r) => [r.id as string, r]));
    let hit = false;
    const put = (r: RowInfo) => ((n) => (n ? ((hit = true), n) : r))(all.get(r.id));
    for (const p of this.pieces) if (p.rows.some((r) => all.has(r.id))) p.rows = p.rows.map(put);
    for (const k of this.kept.values()) k.row = put(k.row);
    if (hit) this.show();
  }
  remove(ids: ReadonlySet<string>) {
    ids.forEach((i) => this.kept.delete(i));
    for (const p of this.pieces) p.rows = p.rows.filter((r) => !ids.has(r.id));
    this.show();
  }
  end() {
    this.ended = true;
    this.listeners.clear();
  }

  private run = (): Promise<void> => (this.work ??= this.turn().finally(() => {
    this.work = undefined;
    // Something was asked for just as it ended.
    if (!this.ended && !this.state.error && this.due()) void this.run();
  }));
  private due(): number | "more" | undefined {
    const i = this.pieces.findIndex((p) => p.stale && (!this.seen || !p.rows.length || p.rows.some((r) => this.seen!.has(r.id))));
    if (i >= 0) return i;
    if (!this.pieces.length || (this.wanted && this.pieces.at(-1)!.next)) return "more";
    this.wanted = false;
    return undefined;
  }
  private async turn() {
    // Everything that is asked for in this moment is one.
    await Promise.resolve();
    for (let failed = 0; !this.ended; ) {
      const due = this.due();
      if (due === undefined) break;
      const old = due === "more" ? undefined : this.pieces[due]!;
      const after = old ? old.after : (this.pieces.at(-1)?.next ?? null);
      const [saves, changes] = [this.o.saves?.(), this.changes];
      let page: RowPage;
      try {
        const a = this.o.asked;
        page = await this.o.host.call("folio.row.list", { database: a.database, filter: a.filter ?? null, sort: a.sort, group: a.group ?? null, typed: a.typed || null, trashed: !!a.trashed, today: today(), after, count: this.o.size ?? 100 });
      } catch (e) {
        if (this.ended) return;
        // The place in the list may have ended with a column that has another type now. Then it begins again.
        if (after && !failed++) {
          this.pieces = this.pieces.slice(0, 1);
          this.pieces.forEach((p) => ((p.stale = true), (p.next = null)));
          continue;
        }
        this.wanted = false;
        this.set({ error: e, fresh: false });
        this.o.onError?.(e);
        return;
      }
      if (this.ended) return;
      this.o.onTitles?.(page.titles);
      const piece: Piece = { after, rows: page.rows, next: page.next, stale: this.o.saves?.() !== saves || this.changes !== changes };
      if (!old) {
        this.wanted = false;
        this.pieces.push(piece);
      } else {
        const i = this.pieces.indexOf(old);
        // It was refreshed in between.
        if (i < 0) continue;
        this.pieces[i] = piece;
        const next = this.pieces[i + 1];
        if (next && !page.next) this.pieces.length = i + 1;
        else if (next && next.after !== page.next) (next.after = page.next), (next.stale = true);
      }
      this.show();
    }
    if (this.ended) return;
    const gone = [...this.kept].filter(([, k]) => k.leaving);
    if (!gone.length) return;
    gone.forEach(([id]) => this.kept.delete(id));
    this.show();
  }
  private show() {
    const seen = new Set<string>();
    let rows = this.pieces.flatMap((p) => p.rows).filter((r) => !seen.has(r.id) && seen.add(r.id));
    for (const [id, k] of this.kept) {
      const there = rows.find((r) => r.id === id);
      if (there) k.row = there;
      const others = there ? rows.filter((r) => r.id !== id) : rows;
      const at = this.placeOf(id, k.after, others) ?? (there ? rows.indexOf(there) : others.length);
      rows = others.toSpliced(at, 0, k.row);
    }
    this.set({ rows, more: !this.pieces.length || !!this.pieces.at(-1)!.next, fresh: !this.pieces.length, error: undefined });
  }
  /** Where it was: between the neighbours it had. Some of them may have gone somewhere else, so the place that fits most of them counts. */
  private placeOf(id: string, after: string | undefined, others: readonly RowInfo[]): number | undefined {
    const old = this.state.rows;
    const own = old.findIndex((r) => r.id === id);
    const at = own >= 0 ? own : after === undefined ? 0 : old.findIndex((r) => r.id === after) + 1;
    const now = new Map(others.map((r, i) => [r.id as string, i]));
    const known = (rows: readonly RowInfo[]) => rows.flatMap((r) => now.get(r.id) ?? []);
    const before = known(old.slice(Math.max(0, at - 10), at)).reverse();
    const behind = known(old.slice(own >= 0 ? at + 1 : at, at + 11));
    let best: { at: number; wrong: number } | undefined;
    for (const place of [...before.map((i) => i + 1), ...behind]) {
      const wrong = before.filter((i) => i >= place).length + behind.filter((i) => i < place).length;
      if (!best || wrong < best.wrong) best = { at: place, wrong };
    }
    return best?.at ?? (own < 0 && after === undefined ? 0 : undefined);
  }
  private set(part: Partial<ListState>) {
    this.state = { ...this.state, ...part };
    this.listeners.forEach((l) => l());
  }
}

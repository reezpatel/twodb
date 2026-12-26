import type { Id } from "@twodb/app-kit/lib";
import type { PageInfo } from "../api/folio.ts";
import { compare, placed } from "./order.ts";

export type PageId = Id<"Page">;
export type Spot = "before" | "after" | "inside";
export const nameOf = (p: Pick<PageInfo, "title"> | undefined) => p?.title.trim() || "Untitled";

/** The pages of a space, as the menu shows them. */
export class Tree {
  readonly pages: readonly PageInfo[];
  readonly byId: ReadonlyMap<PageId, PageInfo>;
  private below = new Map<PageId | null, PageInfo[]>();

  constructor(pages: readonly PageInfo[]) {
    this.pages = pages;
    this.byId = new Map(pages.map((p) => [p.id, p]));
    for (const p of pages) {
      const key = this.parentOf(p);
      this.below.set(key, [...(this.below.get(key) ?? []), p]);
    }
    for (const all of this.below.values()) all.sort((a, b) => compare(a.place, b.place) || compare(a.id, b.id));
  }
  /** One whose page above is not known is at the top, so nothing is hidden. */
  parentOf = (p: PageInfo): PageId | null => (p.parent && this.byId.has(p.parent) ? p.parent : null);
  children = (id: PageId | null): readonly PageInfo[] => this.below.get(id) ?? [];
  /** What is above it, beginning at the top. */
  path(id: PageId): PageInfo[] {
    const out: PageInfo[] = [];
    for (let p = this.byId.get(id); p; ) {
      const above = this.parentOf(p);
      p = above === null ? undefined : this.byId.get(above);
      if (!p || out.includes(p)) break;
      out.unshift(p);
    }
    return out;
  }
  /** It, or something below it. */
  isIn = (id: PageId, top: PageId) => id === top || this.path(id).some((p) => p.id === top);
  /** Those that are seen, from top to bottom. */
  rows(open: ReadonlySet<PageId>): { page: PageInfo; depth: number; hasChildren: boolean }[] {
    const out: { page: PageInfo; depth: number; hasChildren: boolean }[] = [];
    const go = (id: PageId | null, depth: number) => {
      for (const page of this.children(id)) {
        const hasChildren = this.children(page.id).length > 0;
        out.push({ page, depth, hasChildren });
        if (hasChildren && open.has(page.id)) go(page.id, depth + 1);
      }
    };
    go(null, 0);
    return out;
  }
}

/** Where a page goes: below `parent`, before one of the pages there or at the end. */
export interface Target {
  parent: PageId | null;
  before?: PageId;
}
/** Where it is dropped. Without an answer, it cannot go there. */
export function dropped(tree: Tree, id: PageId, over: PageId, spot: Spot): Target | undefined {
  const page = tree.byId.get(over);
  if (!page || tree.isIn(over, id)) return;
  if (spot === "inside") return { parent: over };
  const parent = tree.parentOf(page);
  if (spot === "before") return { parent, before: over };
  const all = tree.children(parent).filter((p) => p.id !== id);
  return { parent, before: all[all.findIndex((p) => p.id === over) + 1]?.id };
}
/** One up or down among its neighbours. */
export function stepped(tree: Tree, id: PageId, by: -1 | 1): Target | undefined {
  const page = tree.byId.get(id);
  if (!page) return;
  const parent = tree.parentOf(page);
  const all = tree.children(parent);
  const i = all.findIndex((p) => p.id === id);
  const next = all[i + by];
  if (next) return { parent, before: by < 0 ? next.id : all[i + 2]?.id };
}
/** The new places in a list after `id` was put before `before`, or at the end. Usually only one. */
export function put(list: readonly { id: string; place: string }[], id: string, before?: string): Map<string, string> {
  const places = new Map(list.map((p) => [p.id, p.place]));
  places.delete(id);
  const ids = list.map((p) => p.id).filter((p) => p !== id);
  const at = before === undefined ? -1 : ids.indexOf(before);
  ids.splice(at < 0 ? ids.length : at, 0, id);
  return placed(ids, (p) => places.get(p));
}

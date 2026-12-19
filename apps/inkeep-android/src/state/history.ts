import type { AppPage } from "./pages";
import { pageFromLocation, pagePath } from "./pages";

/** A direct pin URL gets an in-app list root; React StrictMode cannot duplicate its entry. */
export function initializePages(): AppPage[] {
  const page = pageFromLocation(window.location) ?? ({ kind: "boards" } as const);
  const pages: AppPage[] = page.kind === "pin" ? [page.boardId ? { kind: "board", boardId: page.boardId } : { kind: "boards" }, page] : [page];
  if (readPages(window.history.state)) return pages;
  writePages("replace", page.kind === "pin" ? [pages[0]!] : pages);
  if (page.kind === "pin") writePages("push", pages);
  return pages;
}

export function pushPage(current: AppPage[], page: AppPage): AppPage[] {
  return [...current, page];
}

export function replacePage(current: AppPage[], page: AppPage): AppPage[] {
  return [...current.slice(0, -1), page];
}

/** Recover a direct pin's board as its list root without adding a history entry. */
export function recoverPinBoard(current: AppPage[], boardId: string): AppPage[] | null {
  const page = current[current.length - 1];
  if (page?.kind !== "pin" || page.boardId === boardId) return null;
  const next = replacePage(current, { ...page, boardId });
  if (current.length === 2 && current[0]?.kind === "boards") next[0] = { kind: "board", boardId };
  return next;
}

export function readPages(state: unknown): AppPage[] | null {
  if (!state || typeof state !== "object" || !("inkeep" in state)) return null;
  const pages = (state as { pages?: unknown }).pages;
  if (!Array.isArray(pages) || pages.length === 0) return null;
  const parsed = pages.map((page) => {
    if (!page || typeof page !== "object") return null;
    const item = page as { pathname?: unknown; search?: unknown };
    return typeof item.pathname === "string" && typeof item.search === "string"
      ? pageFromLocation({ pathname: item.pathname, search: item.search, hash: "" })
      : null;
  });
  return parsed.every((page): page is AppPage => page !== null) ? parsed : null;
}

export function writePages(kind: "push" | "replace", pages: AppPage[]) {
  const serialized = pages.map((page) => {
    const url = new URL(pagePath(page), "http://inkeep.local");
    return { pathname: url.pathname, search: url.search };
  });
  try {
    window.history[`${kind}State`]({ inkeep: true, pages: serialized }, "", pagePath(pages[pages.length - 1]!));
  } catch {
    // A custom native origin may reject History API writes; retain the in-memory stack.
  }
}

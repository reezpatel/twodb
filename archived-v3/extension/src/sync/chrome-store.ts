import type { LocalNode, LocalStore } from "./types.js";

/** LocalStore over chrome.bookmarks. Roots are "1" (bar) / "2" (other) in Chrome; detected by position under the tree root, so Edge/Brave work too. */
export const chromeStore: LocalStore = {
  async list() {
    const [root] = await chrome.bookmarks.getTree();
    const out: LocalNode[] = [];
    const [bar, other] = root.children ?? [];
    const walk = (n: chrome.bookmarks.BookmarkTreeNode, parentId: string | null, kind?: "bar" | "other") => {
      out.push({ id: n.id, parentId, title: n.title, url: n.url, index: n.index ?? 0, ...(kind ? { root: kind } : {}) });
      for (const c of n.children ?? []) walk(c, n.id);
    };
    if (bar) walk(bar, root.id, "bar");
    if (other) walk(other, root.id, "other");
    return out;
  },
  async create(parentId, index, node) {
    const r = await chrome.bookmarks.create({
      parentId,
      ...(index !== undefined ? { index } : {}),
      title: node.title,
      ...(node.url !== undefined ? { url: node.url } : {}),
    });
    return r.id;
  },
  async update(id, patch) {
    await chrome.bookmarks.update(id, patch);
  },
  async move(id, parentId, index) {
    await chrome.bookmarks.move(id, { parentId, ...(index !== undefined ? { index } : {}) });
  },
  async remove(id) {
    await chrome.bookmarks.removeTree(id);
  },
};

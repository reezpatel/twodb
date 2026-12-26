import type { BrowserEvent, BookmarkTreeNode, ChromePlatform, MenuInfo, Tab } from "../src/platform/chrome";
import { clone } from "../src/store";

class Event<T extends unknown[]> implements BrowserEvent<T> {
  listeners = new Set<(...args: T) => void>();
  addListener(listener: (...args: T) => void): void { this.listeners.add(listener); }
  removeListener(listener: (...args: T) => void): void { this.listeners.delete(listener); }
  emit(...args: T): void { for (const listener of this.listeners) listener(...args); }
}

export class FakeBookmarks {
  private nodes = new Map<string, BookmarkTreeNode>();
  private serial = 100;
  onCreated = new Event<[string, BookmarkTreeNode]>();
  onChanged = new Event<[string, { title: string; url?: string }]>();
  onMoved = new Event<[string, { parentId: string; oldParentId: string; index: number; oldIndex: number }]>();
  onRemoved = new Event<[string, { parentId: string; index: number; node: BookmarkTreeNode }]>();
  failNext: string | null = null;
  failAlways: string | null = null;
  crashAfterWrite = false;
  beforeWrite: (() => void) | null = null;
  operations: string[] = [];
  constructor(tree: BookmarkTreeNode[] = defaultTree()) { for (const root of tree) this.index(root); }
  private index(node: BookmarkTreeNode): void { this.nodes.set(node.id, node); node.children?.forEach((child) => this.index(child)); }
  private node(id: string): BookmarkTreeNode { const node = this.nodes.get(id); if (!node) throw new Error("Bookmark not found"); return node; }
  async getTree(): Promise<BookmarkTreeNode[]> { return clone([this.node("0")]); }
  async getSubTree(id: string): Promise<BookmarkTreeNode[]> { this.maybeFail("getSubTree"); return [clone(this.node(id))]; }
  async get(id: string): Promise<BookmarkTreeNode[]> { return [clone(this.node(id))]; }
  async create(value: { parentId?: string; index?: number; title?: string; url?: string }): Promise<BookmarkTreeNode> {
    this.maybeFail("create");
    const node: BookmarkTreeNode = { id: `chrome-${this.serial++}`, parentId: value.parentId ?? "1", index: value.index ?? 0, title: value.title ?? "", url: value.url, dateAdded: Date.now(), ...(value.url === undefined ? { children: [] } : {}) };
    this.nodes.set(node.id, node);
    const parent = this.node(node.parentId!); parent.children ??= []; parent.children.splice(node.index!, 0, node);
    this.operations.push(`create:${node.id}`);
    this.onCreated.emit(node.id, clone(node));
    this.afterWrite();
    return clone(node);
  }
  async update(id: string, value: { title?: string; url?: string }): Promise<BookmarkTreeNode> {
    this.maybeFail("update"); const node = this.node(id); Object.assign(node, value); this.operations.push(`update:${id}`); this.onChanged.emit(id, { title: node.title, url: node.url }); this.afterWrite(); return clone(node);
  }
  async move(id: string, value: { parentId?: string; index?: number }): Promise<BookmarkTreeNode> {
    this.maybeFail("move"); const node = this.node(id); const oldParentId = node.parentId!; const oldParent = this.node(oldParentId); oldParent.children = oldParent.children?.filter((child) => child.id !== id);
    node.parentId = value.parentId ?? oldParentId; node.index = value.index ?? 0; const parent = this.node(node.parentId); parent.children ??= []; parent.children.splice(node.index, 0, node); this.operations.push(`move:${id}`); this.onMoved.emit(id, { parentId: node.parentId, oldParentId, index: node.index, oldIndex: 0 }); this.afterWrite(); return clone(node);
  }
  async remove(id: string): Promise<void> { this.maybeFail("remove"); const node = this.node(id); if (node.children?.length) throw new Error("Folder is not empty"); this.erase(node); }
  async removeTree(id: string): Promise<void> { this.maybeFail("removeTree"); this.erase(this.node(id)); }
  private erase(node: BookmarkTreeNode): void {
    const parent = this.node(node.parentId!); parent.children = parent.children?.filter((child) => child.id !== node.id); this.nodes.delete(node.id); this.operations.push(`remove:${node.id}`); this.onRemoved.emit(node.id, { parentId: node.parentId!, index: node.index ?? 0, node: clone(node) }); this.afterWrite();
  }
  userCreate(parentId: string, title: string, url: string): BookmarkTreeNode { const node: BookmarkTreeNode = { id: `user-${this.serial++}`, parentId, index: 0, title, url, dateAdded: 1 }; this.nodes.set(node.id, node); const parent = this.node(parentId); parent.children ??= []; parent.children.unshift(node); return clone(node); }
  userRemove(id: string): void { this.erase(this.node(id)); }
  private maybeFail(operation: string): void { if (this.failAlways === operation) throw new Error("Chrome write refused"); if (this.failNext === operation) { this.failNext = null; throw new Error("Chrome write refused"); } }
  private afterWrite(): void { this.beforeWrite?.(); if (this.crashAfterWrite) { this.crashAfterWrite = false; throw new Error("simulated worker termination after Chrome write"); } }
}

export class FakeEvent<T extends unknown[]> extends Event<T> {}
export function fakeChrome(bookmarks = new FakeBookmarks()): ChromePlatform & { fakeBookmarks: FakeBookmarks; granted: boolean } {
  const local = new Map<string, unknown>();
  let granted = true;
  const platform = {
    fakeBookmarks: bookmarks,
    bookmarks,
    tabs: { query: async () => [{ id: 1, url: "https://example.com/article", title: "Example", favIconUrl: "https://example.com/favicon.ico" }] satisfies Tab[], create: async () => ({}) },
    contextMenus: { create: (properties: Record<string, unknown>) => String(properties.id), removeAll: async () => {}, onClicked: new Event<[MenuInfo, Tab?]>() },
    alarms: { create: () => {}, onAlarm: new Event<[{ name: string }]>() },
    runtime: { onInstalled: new Event<[{ reason: string }]>(), onStartup: new Event<[]>(), onMessage: new Event<[unknown, unknown, (response: unknown) => void]>(), openOptionsPage: async () => {}, getURL: (path: string) => `chrome-extension://test/${path}` },
    omnibox: { onInputChanged: new Event<[string, (suggestions: { content: string; description: string }[]) => void]>(), onInputEntered: new Event<[string, "currentTab"]>(), setDefaultSuggestion: () => {} },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    commands: { onCommand: new Event<[string]>() },
    storage: { local: { get: async (key: string) => ({ [key]: local.get(key) }), set: async (items: Record<string, unknown>) => { for (const [key, value] of Object.entries(items)) local.set(key, clone(value)); }, remove: async (key: string) => { local.delete(key); } }, onChanged: new Event<[Record<string, { oldValue?: unknown; newValue?: unknown }>, string]>() },
    permissions: { request: async () => granted },
    get granted() { return granted; }, set granted(value: boolean) { granted = value; },
  };
  return platform as ChromePlatform & { fakeBookmarks: FakeBookmarks; granted: boolean };
}

export function defaultTree(): BookmarkTreeNode[] {
  return [{ id: "0", title: "Root", children: [
    { id: "1", parentId: "0", index: 0, title: "Bookmarks bar", children: [
      { id: "10", parentId: "1", index: 0, title: "Folder", children: [{ id: "11", parentId: "10", index: 0, title: "One", url: "https://one.example", dateAdded: 1 }] },
    ] },
    { id: "2", parentId: "0", index: 1, title: "Other bookmarks", children: [] },
  ] }];
}

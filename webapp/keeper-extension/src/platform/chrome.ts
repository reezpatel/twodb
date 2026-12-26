/** Minimal browser surface. Production uses Chrome; tests use an in-memory fake. */
export interface BookmarkTreeNode {
  id: string;
  parentId?: string;
  index?: number;
  url?: string;
  title: string;
  dateAdded?: number;
  children?: BookmarkTreeNode[];
  unmodifiable?: "managed";
}
export interface Tab { id?: number; url?: string; title?: string; favIconUrl?: string }
export interface MenuInfo { menuItemId: string | number; linkUrl?: string; pageUrl?: string; selectionText?: string }
export interface BrowserEvent<T extends unknown[]> { addListener(listener: (...args: T) => void): void; removeListener?(listener: (...args: T) => void): void }
export interface BrowserBookmarks {
  getTree(): Promise<BookmarkTreeNode[]>;
  getSubTree(id: string): Promise<BookmarkTreeNode[]>;
  get(id: string): Promise<BookmarkTreeNode[]>;
  create(node: { parentId?: string; index?: number; title?: string; url?: string }): Promise<BookmarkTreeNode>;
  update(id: string, changes: { title?: string; url?: string }): Promise<BookmarkTreeNode>;
  move(id: string, destination: { parentId?: string; index?: number }): Promise<BookmarkTreeNode>;
  remove(id: string): Promise<void>;
  removeTree(id: string): Promise<void>;
  onCreated: BrowserEvent<[string, BookmarkTreeNode]>;
  onChanged: BrowserEvent<[string, { title: string; url?: string }]>;
  onMoved: BrowserEvent<[string, { parentId: string; oldParentId: string; index: number; oldIndex: number }]>;
  onRemoved: BrowserEvent<[string, { parentId: string; index: number; node: BookmarkTreeNode }]>;
}
export interface ChromePlatform {
  bookmarks: BrowserBookmarks;
  tabs: { query(query: { active: true; currentWindow: true }): Promise<Tab[]>; create(options: { url: string }): Promise<unknown> };
  contextMenus: { create(properties: Record<string, unknown>): string | number; removeAll(): Promise<void>; onClicked: BrowserEvent<[MenuInfo, Tab?]> };
  alarms: { create(name: string, info: { delayInMinutes?: number; periodInMinutes?: number }): void; onAlarm: BrowserEvent<[{ name: string }]> };
  runtime: {
    onInstalled: BrowserEvent<[{ reason: string }]>;
    onStartup: BrowserEvent<[]>;
    onMessage: BrowserEvent<[unknown, unknown, (response: unknown) => void]>;
    openOptionsPage(): Promise<void>;
    getURL(path: string): string;
  };
  omnibox: {
    onInputChanged: BrowserEvent<[string, (suggestions: { content: string; description: string }[]) => void]>;
    onInputEntered: BrowserEvent<[string, "currentTab" | "newForegroundTab" | "newBackgroundTab"]>;
    setDefaultSuggestion(suggestion: { description: string }): void;
  };
  action: { setBadgeText(details: { text: string }): Promise<void>; setBadgeBackgroundColor(details: { color: string }): Promise<void> };
  commands: { onCommand: BrowserEvent<[string]> };
  storage: { local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void>; remove(key: string): Promise<void> }; onChanged: BrowserEvent<[Record<string, { oldValue?: unknown; newValue?: unknown }>, string]> };
  permissions: { request(permissions: { origins: string[] }): Promise<boolean> };
  sidePanel?: { open(options: { windowId: number }): Promise<void> };
}
export function browserPlatform(): ChromePlatform { return chrome as unknown as ChromePlatform; }

import { KeeperApiError } from "./api/client";
import type { SearchResult } from "./api/keeper.generated";
import { browserPlatform } from "./platform/chrome";
import { ChromeStateStore } from "./store";
import { KeeperEngine } from "./sync/engine";
import type { Request } from "./messages";
import { randomId, safeWebUrl } from "./util";

const browser = browserPlatform();
const store = new ChromeStateStore(browser.storage.local);
const engine = new KeeperEngine({ store, browser });
let initialized: Promise<void> | null = null;
const pendingOmnibox = new Map<string, string>();

function ready(): Promise<void> {
  initialized ??= engine.install().then(() => { installListeners(); installMenus(); engine.scheduleRetry(); void engine.updateBadge(); });
  return initialized;
}

function installListeners(): void {
  browser.bookmarks.onCreated.addListener((id) => { void engine.onCreated(id).catch(report); });
  browser.bookmarks.onChanged.addListener((id) => { void engine.onChanged(id).catch(report); });
  browser.bookmarks.onMoved.addListener((id) => { void engine.onMoved(id).catch(report); });
  browser.bookmarks.onRemoved.addListener((id) => { void engine.onRemoved(id).catch(report); });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== "keeper.sync") return;
    void engine.state().then((state) => {
      const retry = state.diagnostics.next_retry_at;
      if (retry && retry > Date.now()) return;
      return engine.sync();
    }).catch(report);
  });
  browser.contextMenus.onClicked.addListener((info, tab) => { void contextCapture(info.menuItemId, info.linkUrl ?? info.pageUrl ?? tab?.url, tab?.title).catch(report); });
  browser.commands.onCommand.addListener((command) => {
    if (command === "bookmark-current-tab") void contextCapture("bookmark-page").catch(report);
    if (command === "pin-current-tab") void contextCapture("pin-page").catch(report);
    if (command === "open-keeper-search") void browser.runtime.openOptionsPage();
  });
  browser.omnibox.setDefaultSuggestion({ description: "Search your Keeper bookmarks and visible pins" });
  browser.omnibox.onInputChanged.addListener((text, suggest) => {
    const query = text.trim().slice(0, 200);
    if (!query) { suggest([]); return; }
    void engine.call("keeper.search", { text: query, scope: "all", board: null, after: null, count: 8 }).then((page) => {
      pendingOmnibox.clear();
      const suggestions = page.results.flatMap((result) => {
        const item = searchItem(result);
        if (!item.url) return [];
        const id = randomId("search");
        pendingOmnibox.set(id, item.url);
        return [{ content: id, description: `${escapeXml(item.title)} <url>${escapeXml(hostOnly(item.url))}</url>` }];
      });
      suggest(suggestions);
    }).catch(() => suggest([{ content: query, description: "Keeper is unavailable; open the popup to retry" }]));
  });
  browser.omnibox.onInputEntered.addListener((text, disposition) => {
    const url = pendingOmnibox.get(text);
    if (!url) { void browser.runtime.openOptionsPage(); return; }
    // Search results are server-authorized HTTP(S) URLs. Revalidate before opening.
    try { safeWebUrl(url); } catch { return; }
    if (disposition === "currentTab") void browser.tabs.create({ url });
    else void browser.tabs.create({ url });
  });
}

function installMenus(): void {
  void browser.contextMenus.removeAll().then(() => {
    browser.contextMenus.create({ id: "bookmark-page", title: "Bookmark current page", contexts: ["page"] });
    browser.contextMenus.create({ id: "pin-page", title: "Save current page as a pin", contexts: ["page"] });
    browser.contextMenus.create({ id: "bookmark-link", title: "Bookmark link", contexts: ["link"] });
    browser.contextMenus.create({ id: "pin-link", title: "Pin link", contexts: ["link"] });
  });
}

async function contextCapture(menuItemId: string | number, rawUrl?: string, rawTitle?: string): Promise<void> {
  const id = String(menuItemId);
  let url = rawUrl;
  let title = rawTitle;
  if (id.endsWith("page") || !url) {
    const capture = await engine.capture();
    url = capture.url;
    title ||= capture.title;
  }
  if (!url) throw new KeeperApiError("keeper.url_unsupported", "This link cannot be saved.");
  const kind = id.startsWith("pin") ? "pin" : "bookmark";
  const state = await engine.state();
  if (kind === "pin") {
    // Pins always require an explicit board and confirmation, including context-menu actions.
    await browser.tabs.create({ url: browser.runtime.getURL(`sidepanel.html?capture=pin&url=${encodeURIComponent(url)}&title=${encodeURIComponent(title ?? url)}`) });
    return;
  }
  await engine.saveDraft({ kind, url, title: title ?? url, destination: state.default_folder_id ?? "", section: null, note: "", tags: [] });
}

async function handle(request: Request): Promise<unknown> {
  await ready();
  switch (request.type) {
    case "state": return engine.state();
    case "capture": return engine.capture();
    case "roots": return engine.roots();
    case "pair.start": return engine.beginPairing(request.server, request.name);
    case "pair.permission": return engine.requestPairingPermission();
    case "pair.poll": return engine.finishPairing(true);
    case "sync": return engine.sync();
    case "overview": return engine.refreshOverview();
    case "roots.save": return engine.saveRoots(request.roots);
    case "save": return engine.saveDraft(request.draft, request.id);
    case "draft.retry": return engine.sendDraft(request.id);
    case "draft.discard": return engine.discardDraft(request.id);
    case "search": return engine.call("keeper.search", { text: request.text.trim().slice(0, 200), scope: request.scope, board: null, after: null, count: 50 });
    case "issue.resolve": return engine.resolveIssue(request.issue, request.choice);
    case "disconnect": return engine.disconnect();
    case "connect": return engine.connect();
    case "revoke": return engine.revoke();
    case "reset": return engine.resetLocal();
    case "options.open": return browser.runtime.openOptionsPage();
    case "open": await browser.tabs.create({ url: safeWebUrl(request.url) }); return;
  }
}

browser.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse: (response: unknown) => void) => {
  const request = raw as Request;
  void handle(request).then((value) => sendResponse({ ok: true, value })).catch((error) => {
    sendResponse({ ok: false, error: { code: error instanceof KeeperApiError ? error.code : "keeper.invalid", message: error instanceof KeeperApiError ? error.message : "Keeper could not complete that action. Your local data was left intact." } });
  });
  return true;
});
browser.runtime.onInstalled.addListener(() => { void ready().catch(report); });
browser.runtime.onStartup.addListener(() => { void ready().then(() => engine.sync()).catch(report); });
void ready();

function searchItem(result: SearchResult): { title: string; url: string | null } {
  if ("Bookmark" in result) return { title: result.Bookmark.title, url: result.Bookmark.url };
  return { title: result.Pin.pin.title, url: result.Pin.pin.url || null };
}
function hostOnly(url: string): string { try { return new URL(url).hostname; } catch { return "Saved link"; } }
function escapeXml(value: string): string { return value.replace(/[<>&"']/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[character]!); }
function report(): void { /* Error codes and safe state are persisted by the engine; never log URLs, credentials or mappings. */ }

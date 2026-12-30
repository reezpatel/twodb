import type {
  BoardDetails, BoardSummary, BookmarkFolderRow, BookmarkRow, BookmarkTagLinkRow, BookmarkTagRow,
  BrowserIssueRow, BrowserProfileRow, BrowserRootRow, KeeperData, Overview, PreferenceRow, RecoveryItem,
} from "../types.ts";
import { emptyProjection } from "../types.ts";

export const DEMO_AT = Date.UTC(2026, 11, 28, 9, 30);
const user = "user-demo" as Overview["boards"][number]["board"]["owner_id"];
const id = <T extends string>(value: string) => value as T;
const projection = (title: string, description: string, site: string, extra = {}) => ({ ...emptyProjection, resolved_title: title, resolved_description: description, site_name: site, fetch_state: "ready" as const, fetched_at: DEMO_AT - 3600_000, health_state: "ok" as const, health_at: DEMO_AT - 7200_000, has_favicon: true, ...extra });

export interface DemoState {
  boards: BoardDetails[];
  folders: BookmarkFolderRow[];
  bookmarks: BookmarkRow[];
  tags: BookmarkTagRow[];
  links: BookmarkTagLinkRow[];
  profiles: BrowserProfileRow[];
  roots: BrowserRootRow[];
  issues: BrowserIssueRow[];
  preference: PreferenceRow;
  people: { user: typeof user; name: string; email?: string }[];
}

export function createDemoState(): DemoState {
  const boards: BoardDetails[] = [
    {
      board: { id: id("board-product"), owner_id: user, kind: "shared", name: "Product discovery", description: "A shared reading list for our next product cycle.", icon: "🧭", color: "#475ba4", place: "a0", archived: false, created_by: user, created_at: DEMO_AT - 86400_000 * 84 },
      members: [{ board_id: id("board-product"), user_id: user, added_by: user, added_at: DEMO_AT - 86400_000 * 84 }, { board_id: id("board-product"), user_id: id("user-maya"), added_by: user, added_at: DEMO_AT - 86400_000 * 42 }],
      sections: [{ board_id: id("board-product"), id: id("section-research"), name: "Research", place: "a0", archived: false }, { board_id: id("board-product"), id: id("section-reference"), name: "Reference", place: "a1", archived: false }],
      pins: 3,
      items: [
        { board_id: id("board-product"), id: id("pin-research"), kind: "link", url: "https://www.nngroup.com/articles/design-systems-101/", title: "Design systems, from foundations to governance", note: "Useful framing for our component audit. Revisit the governance checklist.", section_id: id("section-research"), pinned_by: user, created_at: DEMO_AT - 86400_000 * 2, archived: false, ...projection("Design Systems 101", "A practical introduction to design systems and the shared language they create.", "Nielsen Norman Group", { final_url: "https://www.nngroup.com/articles/design-systems-101/" }), },
        { board_id: id("board-product"), id: id("pin-accessibility"), kind: "link", url: "https://www.w3.org/WAI/ARIA/apg/patterns/", title: "ARIA Authoring Practices", note: "Keyboard interaction reference for the pin list.", section_id: id("section-reference"), pinned_by: id("user-maya"), created_at: DEMO_AT - 86400_000 * 4, archived: false, ...projection("ARIA Authoring Practices Guide", "Patterns and examples for accessible web experiences.", "W3C") },
        { board_id: id("board-product"), id: id("pin-note"), kind: "note", url: "", title: "Interview prompts", note: "What was the last thing you saved?\nWhere did you expect to find it again?", section_id: null, pinned_by: user, created_at: DEMO_AT - 86400_000, archived: false, ...emptyProjection },
      ],
      tags: [{ board_id: id("board-product"), id: id("bt-research"), name: "research", color: "#475ba4" }, { board_id: id("board-product"), id: id("bt-a11y"), name: "accessibility", color: "#2f6e48" }],
      pin_tags: [{ board_id: id("board-product"), pin_id: id("pin-research"), tag_id: id("bt-research") }, { board_id: id("board-product"), pin_id: id("pin-accessibility"), tag_id: id("bt-a11y") }],
      attachments: [
                { board_id: id("board-product"), pin_id: id("pin-research"), id: id("attachment-cover"), file: id("file-cover"), name: "design-system-preview.svg", kind: "image/svg+xml", size: 2048, added_by: user, created_at: DEMO_AT - 86400_000 * 2, place: "a0" },
        { board_id: id("board-product"), pin_id: id("pin-accessibility"), id: id("attachment-portrait"), file: id("file-portrait"), name: "portrait-reference.svg", kind: "image/svg+xml", size: 1024, added_by: user, created_at: DEMO_AT - 86400_000 * 4, place: "a0" },
        { board_id: id("board-product"), pin_id: id("pin-research"), id: id("attachment-video"), file: id("file-video"), name: "portrait-walkthrough.webm", kind: "video/webm", size: 695, added_by: user, created_at: DEMO_AT - 86400_000 * 2, place: "a2" },
        { board_id: id("board-product"), pin_id: id("pin-research"), id: id("attachment-brief"), file: id("file-brief"), name: "product-brief.pdf", kind: "application/pdf", size: 2048, added_by: user, created_at: DEMO_AT - 86400_000 * 2, place: "a1" },
        { board_id: id("board-product"), pin_id: id("pin-research"), id: id("attachment-notes"), file: id("file-notes"), name: "research-notes.txt", kind: "text/plain", size: 1024, added_by: user, created_at: DEMO_AT - 86400_000 * 2, place: "a3" },
      ],
    },
    {
      board: { id: id("board-reading"), owner_id: user, kind: "private", name: "Weekend reading", description: "Places, essays, and ideas worth returning to.", icon: "📚", color: "#80520c", place: "a1", archived: false, created_by: user, created_at: DEMO_AT - 86400_000 * 28 },
      members: [{ board_id: id("board-reading"), user_id: user, added_by: user, added_at: DEMO_AT - 86400_000 * 28 }], sections: [], pins: 2,
      items: [
        { board_id: id("board-reading"), id: id("pin-local-first"), kind: "link", url: "https://www.inkandswitch.com/local-first/", title: "Local-first software", note: "Read the ownership and longevity sections again.", section_id: null, pinned_by: user, created_at: DEMO_AT - 86400_000 * 5, archived: false, ...projection("Local-first software", "You own your data, in spite of the cloud.", "Ink & Switch") },
        { board_id: id("board-reading"), id: id("pin-offline"), kind: "link", url: "https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API", title: "Service Worker API", note: "Background reference; Keeper web itself stays online-only.", section_id: null, pinned_by: user, created_at: DEMO_AT - 86400_000 * 7, archived: false, ...projection("Service Worker API", "Service worker documentation on MDN.", "MDN Web Docs") },
      ], tags: [], pin_tags: [], attachments: [],
    },
    {
      board: { id: id("board-archive"), owner_id: user, kind: "private", name: "Old launch ideas", description: "Archived references from the previous launch.", icon: "🗃️", color: "#71717a", place: "a2", archived: true, created_by: user, created_at: DEMO_AT - 86400_000 * 180 },
      members: [{ board_id: id("board-archive"), user_id: user, added_by: user, added_at: DEMO_AT - 86400_000 * 180 }], sections: [], pins: 0, items: [], tags: [], pin_tags: [], attachments: [],
    },
  ];
  const folders: BookmarkFolderRow[] = [
    { id: id("folder-work"), owner_id: user, parent_id: null, name: "Work", place: "a0", source: "manual", created_at: DEMO_AT - 86400_000 * 90, archived: false, previous_parent_id: null, deletion_origin: "normal" },
    { id: id("folder-design"), owner_id: user, parent_id: id("folder-work"), name: "Design systems", place: "a0", source: "manual", created_at: DEMO_AT - 86400_000 * 70, archived: false, previous_parent_id: null, deletion_origin: "normal" },
    { id: id("folder-reading"), owner_id: user, parent_id: null, name: "Reading", place: "a1", source: "manual", created_at: DEMO_AT - 86400_000 * 70, archived: false, previous_parent_id: null, deletion_origin: "normal" },
    { id: id("folder-chrome"), owner_id: user, parent_id: null, name: "Bookmarks bar", place: "a2", source: "chrome", created_at: DEMO_AT - 86400_000 * 60, archived: false, previous_parent_id: null, deletion_origin: "normal" },
    { id: id("folder-travel"), owner_id: user, parent_id: null, name: "Travel", place: "a3", source: "import", created_at: DEMO_AT - 86400_000 * 50, archived: false, previous_parent_id: null, deletion_origin: "normal" },
    { id: id("folder-old"), owner_id: user, parent_id: id("folder-reading"), name: "Finished essays", place: "a4", source: "manual", created_at: DEMO_AT - 86400_000 * 20, archived: true, previous_parent_id: id("folder-reading"), deletion_origin: "normal" },
  ];
  const tags: BookmarkTagRow[] = [
    { id: id("tag-design"), owner_id: user, name: "design", color: "#475ba4" },
    { id: id("tag-reference"), owner_id: user, name: "reference", color: "#2f6e48" },
    { id: id("tag-later"), owner_id: user, name: "read-later", color: "#80520c" },
    { id: id("tag-tools"), owner_id: user, name: "tools", color: "#b32834" },
  ];
  const bookmark = (key: string, title: string, url: string, folder: string | null, source: "manual" | "chrome" | "import", days: number, note = ""): BookmarkRow => ({ id: id(`bookmark-${key}`), owner_id: user, folder_id: folder as BookmarkRow["folder_id"], url, title, note, place: key, source, created_at: DEMO_AT - days * 86400_000, added_at: DEMO_AT - days * 86400_000, archived: false, previous_folder_id: null, deletion_origin: "normal", ...projection(title, `${title} — saved reference for your private Keeper library.`, new URL(url).hostname.replace(/^www\./, "")) });
  const bookmarks: BookmarkRow[] = [
    bookmark("storybook", "Storybook documentation", "https://storybook.js.org/docs", "folder-design", "manual", 1, "Component workshop and interaction testing."),
    bookmark("radix", "Radix UI primitives", "https://www.radix-ui.com/primitives", "folder-design", "manual", 3, "Accessible behavior, styled with our own tokens."),
    bookmark("webaim", "WebAIM contrast checker", "https://webaim.org/resources/contrastchecker/", "folder-design", "chrome", 5),
    bookmark("css", "CSS anchor positioning", "https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning", "folder-work", "chrome", 2, "Try this for anchored popovers after support settles."),
    bookmark("sqlite", "SQLite documentation", "https://www.sqlite.org/docs.html", "folder-work", "manual", 12, "General local database reference."),
    bookmark("long-now", "The Long Now Foundation", "https://longnow.org/", "folder-reading", "manual", 4, "Long-term thinking and the Interval."),
    bookmark("are-na", "Are.na", "https://www.are.na/", null, "manual", 8, "Visual research and slow bookmarks."),
    bookmark("kyoto", "Kyoto official travel guide", "https://kyoto.travel/en", "folder-travel", "import", 16),
    bookmark("duplicate-radix", "Radix UI primitives", "https://www.radix-ui.com/primitives", "folder-work", "import", 15, "Intentional duplicate in another folder."),
    { ...bookmark("dead", "A link that needs attention", "https://example.com/no-longer-here", "folder-reading", "chrome", 22), health_state: "dead", fetch_state: "stale", has_favicon: false },
    { ...bookmark("deleted", "Archived typography notes", "https://practicaltypography.com/", null, "manual", 40), archived: true, previous_folder_id: id("folder-reading"), deletion_origin: "chrome" },
  ];
  const links: BookmarkTagLinkRow[] = [
    { bookmark_id: id("bookmark-storybook"), tag_id: id("tag-design"), owner_id: user }, { bookmark_id: id("bookmark-storybook"), tag_id: id("tag-tools"), owner_id: user },
    { bookmark_id: id("bookmark-radix"), tag_id: id("tag-design"), owner_id: user }, { bookmark_id: id("bookmark-radix"), tag_id: id("tag-reference"), owner_id: user },
    { bookmark_id: id("bookmark-webaim"), tag_id: id("tag-design"), owner_id: user }, { bookmark_id: id("bookmark-css"), tag_id: id("tag-reference"), owner_id: user },
    { bookmark_id: id("bookmark-sqlite"), tag_id: id("tag-reference"), owner_id: user }, { bookmark_id: id("bookmark-long-now"), tag_id: id("tag-later"), owner_id: user },
    { bookmark_id: id("bookmark-duplicate-radix"), tag_id: id("tag-design"), owner_id: user },
  ];
  const profiles: BrowserProfileRow[] = [
    { id: id("profile-work"), owner_id: user, name: "Work Chrome", installation_id: "demo-install-work", credential_id: "demo-key-work", paired_at: DEMO_AT - 86400_000 * 45, last_seen_at: DEMO_AT - 4 * 60_000, revoked_at: null, revision: 184, generation: "g-18", tracked_nodes: 486, pending_changes: 2 },
    { id: id("profile-personal"), owner_id: user, name: "Personal Chrome", installation_id: "demo-install-personal", credential_id: "demo-key-personal", paired_at: DEMO_AT - 86400_000 * 90, last_seen_at: DEMO_AT - 86400_000 * 3, revoked_at: null, revision: 76, generation: "g-4", tracked_nodes: 219, pending_changes: 0, last_error: "keeper.cursor_reset" },
  ];
  const roots: BrowserRootRow[] = [
    { profile_id: id("profile-work"), root_chrome_id: "1", owner_id: user, folder_id: id("folder-chrome"), root_path: "Bookmarks bar", enabled: true },
    { profile_id: id("profile-work"), root_chrome_id: "2", owner_id: user, folder_id: id("folder-work"), root_path: "Other bookmarks / Work", enabled: true },
    { profile_id: id("profile-personal"), root_chrome_id: "1", owner_id: user, folder_id: id("folder-chrome"), root_path: "Bookmarks bar", enabled: true },
  ];
  const issues: BrowserIssueRow[] = [
    { id: id("issue-conflict"), owner_id: user, profile_id: id("profile-work"), kind: "conflict", chrome_id: "842", row_id: "bookmark-css", operation_id: "op-demo-1", code: "keeper.conflict", details: "The title and folder changed in both places since the last acknowledged sync.", state: "open", created_at: DEMO_AT - 18 * 60_000, resolved_at: null, keeper_version: { title: "CSS anchor positioning", url: "https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning", folder: "Work", note: "Try this for anchored popovers after support settles.", updated_at: DEMO_AT - 30 * 60_000 }, chrome_version: { title: "CSS anchoring — MDN", url: "https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning", folder: "Bookmarks bar / Browser", note: "Try this for anchored popovers after support settles.", updated_at: DEMO_AT - 25 * 60_000 } },
    { id: id("issue-apply"), owner_id: user, profile_id: id("profile-personal"), kind: "needs_reconcile", chrome_id: null, row_id: null, operation_id: null, code: "keeper.cursor_reset", details: "The retained sync cursor is no longer available. A full selected-root snapshot is required.", state: "open", created_at: DEMO_AT - 86400_000 * 2, resolved_at: null },
  ];
  return {
    boards, folders, bookmarks, tags, links, profiles, roots, issues, people: [
      { user, name: "Alex Morgan", email: "alex@example.test" },
      { user: id("user-maya"), name: "Maya Chen", email: "maya@example.test" },
      { user: id("user-noah"), name: "Noah Williams", email: "noah@example.test" },
    ],
    preference: { id: id("preference-demo"), owner_id: user, default_board_id: id("board-product"), default_folder_id: id("folder-design"), health_checks: true },
  };
}

export function demoOverview(state: DemoState): Overview {
  return {
    boards: state.boards.map(summaryOf), recent_bookmarks: state.bookmarks.filter((b) => !b.archived).sort((a, b) => b.created_at - a.created_at).slice(0, 5),
    profiles: state.profiles, preference: state.preference, open_browser_issues: state.issues.filter((i) => i.state === "open").length,
  };
}
export function summaryOf(board: BoardDetails): BoardSummary {
  return { board: board.board, members: board.members, sections: board.sections, pins: board.items.filter((pin) => !pin.archived).length };
}
export function demoDeleted(state: DemoState): RecoveryItem[] {
  const folders = state.folders.filter((f) => f.archived).map((folder) => ({ key: `folder:${folder.id}`, kind: "folder" as const, title: folder.name, detail: "Bookmark folder and subtree", original_location: folder.previous_parent_id ? state.folders.find((f) => f.id === folder.previous_parent_id)?.name ?? "Original parent unavailable" : "Library root", location_valid: !!folder.previous_parent_id && state.folders.some((f) => f.id === folder.previous_parent_id && !f.archived), deletion_origin: folder.deletion_origin as "normal" | "chrome", archived_at: null, folder }));
  const bookmarks = state.bookmarks.filter((b) => b.archived).map((bookmark) => ({ key: `bookmark:${bookmark.id}`, kind: "bookmark" as const, title: bookmark.title || bookmark.url, detail: bookmark.url, original_location: bookmark.previous_folder_id ? state.folders.find((f) => f.id === bookmark.previous_folder_id)?.name ?? "Original folder unavailable" : "Unsorted", location_valid: bookmark.previous_folder_id ? state.folders.some((f) => f.id === bookmark.previous_folder_id && !f.archived) : true, deletion_origin: bookmark.deletion_origin as "normal" | "chrome", archived_at: bookmark.created_at, bookmark }));
  const boards = state.boards.filter((b) => b.board.archived).map((board) => ({ key: `board:${board.board.id}`, kind: "board" as const, title: board.board.name, detail: `${board.items.length} pins`, original_location: "Boards", location_valid: true, deletion_origin: "normal" as const, archived_at: board.board.created_at, board: summaryOf(board) }));
  return [...bookmarks, ...folders, ...boards];
}

/** Compile-time guard: fixture state must stay compatible with the application port. */
export type DemoDataFactory = (options?: { latency?: number }) => KeeperData;

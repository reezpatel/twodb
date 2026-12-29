import type { Board, Bookmark, Fixture, Folder, Pin } from "./types";

const people = [
  { id: "you", name: "Reez Patel", email: "reez@twodb.io", owner: true, current: true },
  { id: "maya", name: "Maya Chen", email: "maya@example.com" },
  { id: "jon", name: "Jon Bell", email: "jon@example.com" },
  { id: "alex", name: "Alex Kim", email: "alex@example.com" },
];

const boards: Board[] = [
  { id: "board-product", name: "Product discovery", description: "A shared reading list for our next product cycle.", icon: "🧭", kind: "shared", members: people.slice(0, 2), sections: [{ id: "research", name: "Research" }, { id: "reference", name: "Reference" }] },
  { id: "board-reading", name: "Weekend reading", description: "Places, essays, and ideas worth returning to.", icon: "📚", kind: "private", members: people.slice(0, 1), sections: [] },
];

const pin = (id: string, board: string, title: string, url: string, section: string | null, tags: string[], days: number, note: string, author = "Reez"): Pin => ({
  id, board, kind: "link", title, url, note, section, tags, author, createdAt: Date.UTC(2026, 11, 28) - days * 86_400_000,
  created: days === 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`, state: "ready", site: url ? new URL(url).hostname.replace(/^www\./, "") : undefined, health: "ok",
});

export const pins: Pin[] = [
  { ...pin("pin-note", "board-product", "Interview prompts", "", null, ["discovery"], 0, "What was the last thing you saved?\nWhere did you expect to find it again?"), kind: "note", state: undefined, site: undefined, health: undefined },
  pin("pin-research", "board-product", "Design systems, from foundations to governance", "https://www.nngroup.com/articles/design-systems-101/", "research", ["research", "design systems"], 1, "Useful framing for our component audit. Revisit the governance checklist."),
  pin("pin-accessibility", "board-product", "ARIA Authoring Practices", "https://www.w3.org/WAI/ARIA/apg/patterns/", "reference", ["accessibility"], 4, "Keyboard interaction reference for every control.", "Maya"),
  pin("pin-local-first", "board-reading", "Local-first software", "https://www.inkandswitch.com/local-first/", null, ["architecture"], 5, "Read the ownership and longevity sections again."),
  pin("pin-offline", "board-reading", "Service Worker API", "https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API", null, ["reference"], 7, "Background reference; Keeper web itself stays online-only."),
];

const folders: Folder[] = [
  { id: "folder-work", name: "Work", parent: null, source: "manual" },
  { id: "folder-design", name: "Design systems", parent: "folder-work", source: "manual" },
  { id: "folder-reading", name: "Reading", parent: null, source: "manual" },
  { id: "folder-chrome", name: "Bookmarks bar", parent: null, source: "chrome" },
  { id: "folder-travel", name: "Travel", parent: null, source: "import" },
];

const bookmark = (id: string, title: string, url: string, folder: string | null, source: "manual" | "chrome" | "import", days: number, tags: string[], note = ""): Bookmark => ({
  id, title, url, folder, source, note, tags, createdAt: Date.UTC(2026, 11, 28) - days * 86_400_000,
  created: days === 1 ? "Yesterday" : `${days} days ago`, site: new URL(url).hostname.replace(/^www\./, ""), health: "ok", state: "ready",
});

export const bookmarks: Bookmark[] = [
  bookmark("bookmark-storybook", "Storybook documentation", "https://storybook.js.org/docs", "folder-design", "manual", 1, ["design", "tools"], "Component workshop and interaction testing."),
  bookmark("bookmark-css", "CSS anchor positioning", "https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning", "folder-work", "chrome", 2, ["reference"], "Try this for anchored popovers after support settles."),
  bookmark("bookmark-radix", "Radix UI primitives", "https://www.radix-ui.com/primitives", "folder-design", "manual", 3, ["design", "reference"], "Accessible behavior, styled with our own tokens."),
  bookmark("bookmark-long-now", "The Long Now Foundation", "https://longnow.org/", "folder-reading", "manual", 4, ["read-later"], "Long-term thinking and the Interval."),
  bookmark("bookmark-webaim", "WebAIM contrast checker", "https://webaim.org/resources/contrastchecker/", "folder-design", "chrome", 5, ["design"]),
  bookmark("bookmark-are-na", "Are.na", "https://www.are.na/", null, "manual", 8, ["read-later"], "Visual research and slow bookmarks."),
  bookmark("bookmark-sqlite", "SQLite documentation", "https://www.sqlite.org/docs.html", "folder-work", "manual", 12, ["reference"], "General local database reference."),
  bookmark("bookmark-duplicate", "Radix UI primitives", "https://www.radix-ui.com/primitives", "folder-work", "import", 15, ["design"], "Intentional duplicate in another folder."),
  bookmark("bookmark-kyoto", "Kyoto official travel guide", "https://kyoto.travel/en", "folder-travel", "import", 16, ["read-later"]),
  { ...bookmark("bookmark-dead", "A link that needs attention", "https://example.com/no-longer-here", "folder-reading", "chrome", 22, ["read-later"]), health: "dead", state: "stale" },
];

export function makeFixture(): Fixture {
  return structuredClone({
    boards, pins, folders, bookmarks, people,
    profiles: [
      { id: "profile-work", name: "Work Chrome", device: "MacBook Pro · Chrome 143", status: "attention", roots: ["Bookmarks bar", "Work"], seen: "4 minutes ago", bookmarks: 486, pending: 2, generation: "Generation 18", diagnostic: "A retained conflict needs a decision before this branch can continue." },
      { id: "profile-personal", name: "Personal Chrome", device: "MacBook Air · Chrome 143", status: "synced", roots: ["Bookmarks bar"], seen: "18 minutes ago", bookmarks: 212, pending: 0, generation: "Generation 7" },
      { id: "profile-old", name: "Old laptop", device: "Windows · Chrome 138", status: "revoked", roots: ["Bookmarks bar"], seen: "3 weeks ago", bookmarks: 0, pending: 0, generation: "Revoked" },
    ],
    deleted: [
      { id: "bookmark-deleted", kind: "bookmark", title: "Archived typography notes", detail: "practicaltypography.com", location: "Reading", locationValid: true, origin: "chrome", when: "12 days ago" },
      { id: "folder-old", kind: "folder", title: "Finished essays", detail: "Folder and its saved contents", location: "Reading", locationValid: true, origin: "manual", when: "18 days ago" },
      { id: "pin-old", kind: "pin", title: "Launch checklist", detail: "Product discovery · note", location: "Research", locationValid: true, origin: "manual", when: "21 days ago" },
      { id: "bookmark-orphan", kind: "bookmark", title: "An older reference", detail: "example.com/reference", location: "Folder no longer available", locationValid: false, origin: "manual", when: "3 months ago" },
    ],
  });
}

export const sourceTone = (source: string) => source === "chrome" ? "info" as const : source === "import" ? "warning" as const : "neutral" as const;


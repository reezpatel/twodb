import { landscapePreview, portraitPreview, portraitVideo } from "./media-fixtures";
import type { Board, Bookmark, Fixture, Folder, Pin } from "./types";
import { keeperAttachment } from "./types";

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
  pin("pin-research", "board-product", "Design systems, from foundations to governance", "https://www.nngroup.com/articles/design-systems-101/", "research", ["research", "design systems"], 1, "Useful framing for our component audit. Revisit the governance checklist for design tokens, contribution guidelines, and accessibility reviews.", "Reez"),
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

const bookmark = (id: string, title: string, url: string, folder: string | null, source: "manual" | "chrome" | "import", days: number, note = ""): Bookmark => ({
  id, title, url, folder, source, note, createdAt: Date.UTC(2026, 11, 28) - days * 86_400_000,
  created: days === 1 ? "Yesterday" : `${days} days ago`, site: new URL(url).hostname.replace(/^www\./, ""), health: "ok", state: "ready",
});

export const bookmarks: Bookmark[] = [
  bookmark("bookmark-storybook", "Storybook documentation", "https://storybook.js.org/docs", "folder-design", "manual", 1, "Component workshop and interaction testing."),
  bookmark("bookmark-css", "CSS anchor positioning", "https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_anchor_positioning", "folder-work", "chrome", 2, "Try this for anchored popovers after support settles."),
  bookmark("bookmark-radix", "Radix UI primitives", "https://www.radix-ui.com/primitives", "folder-design", "manual", 3, "Accessible behavior, styled with our own tokens."),
  bookmark("bookmark-long-now", "The Long Now Foundation", "https://longnow.org/", "folder-reading", "manual", 4, "Long-term thinking and the Interval."),
  bookmark("bookmark-webaim", "WebAIM contrast checker", "https://webaim.org/resources/contrastchecker/", "folder-design", "chrome", 5),
  bookmark("bookmark-are-na", "Are.na", "https://www.are.na/", null, "manual", 8, "Visual research and slow bookmarks."),
  bookmark("bookmark-sqlite", "SQLite documentation", "https://www.sqlite.org/docs.html", "folder-work", "manual", 12, "General local database reference."),
  bookmark("bookmark-duplicate", "Radix UI primitives", "https://www.radix-ui.com/primitives", "folder-work", "import", 15, "Intentional duplicate in another folder."),
  bookmark("bookmark-kyoto", "Kyoto official travel guide", "https://kyoto.travel/en", "folder-travel", "import", 16),
  { ...bookmark("bookmark-dead", "A link that needs attention", "https://example.com/no-longer-here", "folder-reading", "chrome", 22), health: "dead", state: "stale" },
];

export function makeFixture(): Fixture {
  const pin = pins.find((row) => row.id === "pin-research");
  if (pin) {
    pin.previewUrl = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 800 600'%3E%3Crect width='800' height='600' fill='%232e3450'/%3E%3Crect x='64' y='64' width='260' height='472' rx='16' fill='%23ece8dd'/%3E%3Crect x='364' y='64' width='372' height='196' rx='16' fill='%23d1b578'/%3E%3Crect x='364' y='300' width='176' height='236' rx='16' fill='%2384a59d'/%3E%3Crect x='560' y='300' width='176' height='236' rx='16' fill='%23bd877d'/%3E%3C/svg%3E";
    pin.faviconUrl = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%232e3450'/%3E%3Cpath d='M9 8h6v16H9zm9 0h6v16h-6z' fill='%23ece8dd'/%3E%3C/svg%3E";
    pin.attachments = [keeperAttachment("attachment-cover", "design-system-preview.png", "image/png", 2048), keeperAttachment("attachment-brief", "product-brief.pdf", "application/pdf", 2048), keeperAttachment("attachment-notes", "research-notes.txt")];
  }
  return structuredClone({
    boards, pins: pins.map((row) => {
      if (row.id === "pin-research") return { ...row, attachments: [{ ...keeperAttachment("attachment-cover", "design-system-preview.png", "image/png", 2048), url: landscapePreview }, keeperAttachment("attachment-brief", "product-brief.pdf", "application/pdf", 2048), { ...keeperAttachment("attachment-video", "portrait-walkthrough.webm", "video/webm", 695), url: portraitVideo }, keeperAttachment("attachment-notes", "research-notes.txt")] };
      if (row.id === "pin-accessibility") return { ...row, attachments: [{ ...keeperAttachment("attachment-portrait", "portrait-reference.svg", "image/svg+xml", 1024), url: portraitPreview }] };
      return row;
    }),
    folders, bookmarks, people,
    profiles: [
      { id: "profile-work", name: "Work Chrome", device: "MacBook Pro · Chrome 143", status: "attention", folders: [
        { id: "bar", name: "Bookmarks bar", parent: null, synced: true },
        { id: "work", name: "Work", parent: "bar", synced: true },
        { id: "design", name: "Design systems", parent: "work", synced: true },
        { id: "research", name: "Research", parent: "design", synced: true },
        { id: "other", name: "Other bookmarks", parent: null, synced: false },
        { id: "mobile", name: "Mobile bookmarks", parent: null, synced: false },
      ], seen: "4 minutes ago", bookmarks: 486, pending: 2, generation: "Generation 18", diagnostic: "A retained conflict needs a decision before this branch can continue." },
      { id: "profile-personal", name: "Personal Chrome", device: "MacBook Air · Chrome 143", status: "synced", folders: [{ id: "personal-bar", name: "Bookmarks bar", parent: null, synced: true }, { id: "personal-other", name: "Other bookmarks", parent: null, synced: false }], seen: "18 minutes ago", bookmarks: 212, pending: 0, generation: "Generation 7" },
      { id: "profile-old", name: "Old laptop", device: "Windows · Chrome 138", status: "revoked", folders: [{ id: "old-bar", name: "Bookmarks bar", parent: null, synced: true }], seen: "3 weeks ago", bookmarks: 0, pending: 0, generation: "Revoked" },
    ],
    deleted: [
      { id: "bookmark-deleted", kind: "bookmark", title: "Archived typography notes", detail: "practicaltypography.com", location: "Reading", locationValid: true, origin: "chrome", when: "12 days ago" },
      { id: "folder-old", kind: "folder", title: "Finished essays", detail: "Folder and its saved contents", location: "Reading", locationValid: true, origin: "manual", when: "18 days ago" },
      { id: "bookmark-orphan", kind: "bookmark", title: "An older reference", detail: "example.com/reference", location: "Folder no longer available", locationValid: false, origin: "manual", when: "3 months ago" },
    ],
  });
}

export const sourceTone = (source: string) => source === "chrome" ? "info" as const : source === "import" ? "warning" as const : "neutral" as const;


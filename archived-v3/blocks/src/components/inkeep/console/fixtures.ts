import type { InkeepConsoleBoard, InkeepConsoleBookmark, InkeepConsoleDeletedItem, InkeepConsolePinDetail, InkeepConsoleTag } from "./types";
import type { PinCardData } from "../pin-card";
import type { FolderTreeNode } from "../folder-tree";

/** Encoded SVGs keep Storybook deterministic and make no network requests. */
export function inkeepConsoleSvg(color: string, label: string, secondary = "#ffffff"): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="520" viewBox="0 0 720 520"><rect width="720" height="520" rx="24" fill="${color}"/><circle cx="610" cy="88" r="120" fill="${secondary}" opacity=".12"/><path d="M0 390 180 240l120 100 120-80 300 230v30H0Z" fill="${secondary}" opacity=".14"/><text x="48" y="90" fill="${secondary}" font-family="Arial,sans-serif" font-size="22" letter-spacing="4">INKEEP</text><text x="48" y="450" fill="${secondary}" font-family="Arial,sans-serif" font-size="42" font-weight="600">${label}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export function inkeepConsoleFavicon(color: string, letter: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="14" fill="${color}"/><text x="32" y="43" text-anchor="middle" fill="white" font-family="Arial,sans-serif" font-size="34" font-weight="700">${letter}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export const inkeepConsoleBoards: InkeepConsoleBoard[] = [
  { id: "board-design", name: "Design inspiration", description: "Interfaces, typography and thoughtful details.", pinCount: 3 },
  { id: "board-reading", name: "Reading list", description: "Essays and references to revisit.", pinCount: 2 },
  { id: "board-research", name: "Product research", description: null, pinCount: 1 },
];

export const inkeepConsolePins: PinCardData[] = [
  {
    id: "pin-calm",
    title: "Designing a calmer internet",
    description: "Notes on software that helps people keep what matters, with practical patterns for personal archives.",
    note: "Revisit the section about intentional defaults.",
    tags: ["design", "reading"],
    assets: [
      { id: "calm-cover", kind: "image", src: inkeepConsoleSvg("#315c55", "Calm software"), alt: "Abstract calm software cover" },
      {
        id: "calm-document",
        kind: "file",
        src: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
        fileName: "calm-software.pdf",
        contentType: "application/pdf",
      },
      { id: "calm-video", kind: "video", src: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4", alt: "A short product film" },
    ],
    href: "https://example.com/articles/calm",
    hostLabel: "Reddit",
    faviconSrc: inkeepConsoleFavicon("#315c55", "R"),
    addedAt: "Dec 19, 2026",
  },
  {
    id: "pin-references",
    title: "Interface references",
    description: "A collection of captures from the design review.",
    note: "Compare the empty states before the next review.",
    tags: ["capture", "ui", "reference"],
    assets: [
      { id: "reference-one", kind: "image", src: inkeepConsoleSvg("#4f46e5", "Navigation"), alt: "Navigation reference" },
      { id: "reference-two", kind: "image", src: inkeepConsoleSvg("#8b5e34", "Details"), alt: "Detail reference" },
    ],
    hostLabel: "Facebook",
    addedAt: "Dec 18, 2026",
  },
  {
    id: "pin-typography",
    title: "A practical guide to editorial typography",
    description: "A visual reference for readable, expressive interfaces.",
    tags: ["design", "typography"],
    assets: [{ id: "type-cover", kind: "image", src: inkeepConsoleSvg("#92400e", "Typography"), alt: "Typography reference" }],
    href: "https://typography.example.com/guide",
    hostLabel: "Unpatch",
    addedAt: "Dec 17, 2026",
    faviconSrc: inkeepConsoleFavicon("#92400e", "T"),
  },
  {
    id: "pin-plain",
    title: "The humble bookmark",
    description: "A link-only pin with no hero image.",
    tags: ["reading"],
    assets: [],
    href: "https://example.com/bookmarks",
    hostLabel: "example.com",
  },
  {
    id: "pin-failed",
    title: "Unavailable article",
    tags: ["research"],
    assets: [],
    href: "https://gone.example.com/story",
    hostLabel: "gone.example.com",
    failed: true,
    failedReason: "The origin returned 404",
  },
];

export const inkeepConsolePinDetails: InkeepConsolePinDetail[] = inkeepConsolePins.map((pin) => ({
  id: pin.id,
  title: pin.title,
  description: pin.description,
  note: pin.note,
  assets: pin.assets,
  faviconSrc: pin.faviconSrc,
  url: pin.href,
  site: pin.hostLabel,
  status: pin.failed ? "Metadata fetch failed" : "Ready",
  tags: pin.tags,
  addedAt: "January 12, 2025",
}));

export const inkeepConsoleTags: InkeepConsoleTag[] = [
  { tag: "design", count: 2 },
  { tag: "reading", count: 2 },
  { tag: "capture", count: 1 },
  { tag: "typography", count: 1 },
];

export const inkeepConsoleFolderTree: FolderTreeNode[] = [
  {
    id: "folder-work",
    name: "Work",
    count: 3,
    children: [
      {
        id: "folder-research",
        name: "Research",
        count: 2,
        children: [{ id: "folder-competitors", name: "Competitors", count: 1, children: [] }],
      },
      { id: "folder-specs", name: "Specifications", count: 1, children: [] },
    ],
  },
  { id: "folder-personal", name: "Personal", count: 2, children: [{ id: "folder-travel", name: "Travel", count: 2, children: [] }] },
];

export const inkeepConsoleBookmarks: InkeepConsoleBookmark[] = [
  {
    id: "bookmark-calm",
    folderId: "folder-research",
    title: "Designing a calmer internet",
    url: "https://example.com/articles/calm",
    hostLabel: "example.com",
    description: "Patterns for calmer, more durable personal software.",
    faviconSrc: inkeepConsoleFavicon("#315c55", "E"),
  },
  {
    id: "bookmark-accessibility",
    folderId: "folder-specs",
    title: "Web Content Accessibility Guidelines",
    url: "https://www.w3.org/TR/WCAG22/",
    hostLabel: "w3.org",
    description: "The accessibility standard and supporting techniques.",
    faviconSrc: inkeepConsoleFavicon("#1d4ed8", "W"),
  },
  {
    id: "bookmark-competitor",
    folderId: "folder-competitors",
    title: "Competitor product notes",
    url: "https://product.example.com/notes",
    hostLabel: "product.example.com",
    faviconSrc: inkeepConsoleFavicon("#7c3aed", "P"),
  },
  {
    id: "bookmark-unfiled",
    folderId: null,
    title: "Unfiled reading",
    url: "https://reading.example.com/essay",
    hostLabel: "reading.example.com",
    description: "A saved essay without a folder.",
  },
  {
    id: "bookmark-travel",
    folderId: "folder-travel",
    title: "Train travel field guide",
    url: "https://travel.example.com/rail",
    hostLabel: "travel.example.com",
    faviconSrc: inkeepConsoleFavicon("#0f766e", "T"),
  },
  {
    id: "bookmark-weekend",
    folderId: "folder-travel",
    title: "Weekend itinerary",
    url: "https://travel.example.com/weekend",
    hostLabel: "travel.example.com",
    faviconSrc: inkeepConsoleFavicon("#0f766e", "T"),
  },
  {
    id: "bookmark-personal",
    folderId: "folder-personal",
    title: "A recipe to keep",
    url: "https://recipes.example.com/favorite",
    hostLabel: "recipes.example.com",
  },
];

export const inkeepConsoleDeletedItems: InkeepConsoleDeletedItem[] = [
  { id: "deleted-folder", kind: "folder", title: "Old projects", createdAt: "2025-01-04T10:00:00.000Z", createdLabel: "Jan 4, 2025" },
  {
    id: "deleted-bookmark",
    kind: "bookmark",
    title: "An archived product announcement",
    url: "https://archive.example.com/announcement",
    createdAt: "2025-01-08T10:00:00.000Z",
    createdLabel: "Jan 8, 2025",
  },
  {
    id: "deleted-essay",
    kind: "bookmark",
    title: "An essay removed from Reading list",
    url: "https://reading.example.com/old-essay",
    createdAt: "2025-01-11T10:00:00.000Z",
    createdLabel: "Jan 11, 2025",
  },
];

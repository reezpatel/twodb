import { pinHostLabel } from "@twodb/blocks";
import type { BookmarkRowData, FolderTreeNode, InkeepConsoleBookmark, MediaCarouselItem, PinCardData, PinDetailData } from "@twodb/blocks";
import { bookmarkFaviconUrl, pinFaviconUrl, type Bookmark, type BookmarkFolder, type Pin } from "./inkeep-client";

/** A pin's media as carousel slides, in display order. A link pin shows its fetched preview image; an uploaded
 * pin shows every asset. Slides without a signed URL are skipped (never a broken slide). */
function slidesOf(pin: Pin): MediaCarouselItem[] {
  const slides: MediaCarouselItem[] = pin.assets.flatMap((a) =>
    a.url
      ? [{ id: a.id, kind: a.kind, src: a.url, alt: pin.title ?? "pin media", fileName: a.fileName ?? undefined, size: a.size, contentType: a.contentType }]
      : [],
  );
  if (slides.length === 0 && pin.imageUrl) slides.push({ id: `preview-${pin.id}`, kind: "image", src: pin.imageUrl, alt: pin.title ?? pin.url ?? "pin" });
  return slides;
}

export function toPinCard(pin: Pin): PinCardData {
  const href = pin.finalUrl ?? pin.url;
  const addedAt = new Date(pin.createdAt);
  return {
    id: pin.id,
    title: pin.title ?? pin.url ?? "Untitled pin",
    description: pin.description,
    note: pin.note,
    tags: pin.tags,
    assets: slidesOf(pin),
    href,
    hostLabel: pinHostLabel(pin.siteName, href),
    faviconSrc: pinFaviconUrl(pin),
    addedAt: Number.isNaN(addedAt.getTime()) ? pin.createdAt : addedAt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
    failed: pin.status === "error",
    failedReason: pin.fetchError,
  };
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function toPinDetail(pin: Pin): PinDetailData & { id: string } {
  return {
    id: pin.id,
    title: pin.title ?? pin.url ?? "Untitled pin",
    description: pin.description,
    note: pin.note,
    assets: slidesOf(pin),
    faviconSrc: pinFaviconUrl(pin),
    url: pin.finalUrl ?? pin.url,
    site: pin.siteName,
    status: pin.status,
    tags: pin.tags,
    addedAt: formatDate(pin.createdAt),
  };
}

function bookmarkHost(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, "");
  } catch {
    return raw;
  }
}

export function toBookmarkRow(b: Bookmark): InkeepConsoleBookmark {
  const row: BookmarkRowData = {
    id: b.id,
    title: b.title ?? b.url,
    url: b.url,
    hostLabel: bookmarkHost(b.url),
    faviconSrc: bookmarkFaviconUrl(b),
  };
  return { ...row, description: b.description, folderId: b.folderId };
}

/** Builds the controlled Blocks tree from parent links. Orphans render at root. */
export function toBookmarkFolderTree(folders: BookmarkFolder[]): FolderTreeNode[] {
  const byParent = new Map<string | null, BookmarkFolder[]>();
  for (const folder of folders) {
    const key = folder.parentId && folders.some((parent) => parent.id === folder.parentId) ? folder.parentId : null;
    byParent.set(key, [...(byParent.get(key) ?? []), folder]);
  }
  const sort = (list: BookmarkFolder[]) => [...list].sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
  const build = (parentId: string | null): FolderTreeNode[] =>
    sort(byParent.get(parentId) ?? []).map((folder) => ({ id: folder.id, name: folder.name, count: folder.bookmarkCount, children: build(folder.id) }));
  return build(null);
}

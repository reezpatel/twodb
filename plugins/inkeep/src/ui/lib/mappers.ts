import type { BookmarkRowData, MediaCarouselItem, PinCardData, PinDetailData } from "@twodb/blocks";
import { bookmarkFaviconUrl, pinFaviconUrl, type Bookmark, type Pin } from "./inkeep-client";

function host(raw: string | null | undefined): string {
  if (!raw) return "media";
  try {
    return new URL(raw).hostname.replace(/^www\./, "");
  } catch {
    return raw;
  }
}

/** A pin's media as carousel slides, in display order. A link pin shows its fetched preview image; an uploaded
 * pin shows every asset. Slides without a signed URL are skipped (never a broken slide). */
function slidesOf(pin: Pin): MediaCarouselItem[] {
  const slides: MediaCarouselItem[] = pin.assets.flatMap((a) => (a.url ? [{ id: a.id, kind: a.kind, src: a.url, alt: pin.title ?? "pin media", fileName: a.fileName ?? undefined, size: a.size }] : []));
  if (slides.length === 0 && pin.imageUrl) slides.push({ id: `preview-${pin.id}`, kind: "image", src: pin.imageUrl, alt: pin.title ?? pin.url ?? "pin" });
  return slides;
}

export function toPinCard(pin: Pin): PinCardData {
  const href = pin.finalUrl ?? pin.url;
  return {
    id: pin.id,
    title: pin.title ?? pin.url ?? "Untitled pin",
    description: pin.description,
    note: pin.note,
    tags: pin.tags,
    assets: slidesOf(pin),
    href,
    hostLabel: pin.siteName ?? host(href),
    faviconSrc: pinFaviconUrl(pin),
    failed: pin.status === "error",
    failedReason: pin.fetchError,
  };
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function toPinDetail(pin: Pin): PinDetailData {
  return {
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

export function toBookmarkRow(b: Bookmark): BookmarkRowData {
  return {
    id: b.id,
    title: b.title ?? b.url,
    url: b.url,
    hostLabel: host(b.url),
    faviconSrc: bookmarkFaviconUrl(b),
  };
}

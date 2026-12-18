import type { BookmarkRowData, PinCardData, PinDetailData } from "@twodb/blocks";
import { bookmarkFaviconUrl, pinFaviconUrl, pinImageUrl, pinMediaUrl, type Bookmark, type Pin } from "./inkeep-client";

function host(raw: string | null | undefined): string {
  if (!raw) return "media";
  try {
    return new URL(raw).hostname.replace(/^www\./, "");
  } catch {
    return raw;
  }
}

function heroOf(pin: Pin): PinCardData["hero"] {
  // The asset URLs are presigned per response; null means "no signed URL for this pin" (asset absent, or
  // presigning failed) — never hand a null src to Blocks, show the next best thing instead.
  const media = pinMediaUrl(pin);
  if (media && pin.hasMedia && pin.mediaContentType?.startsWith("video/")) return { kind: "video", src: media };
  if (media && pin.hasMedia) return { kind: "image", src: media, alt: pin.title ?? "pin media" };
  if (pin.hasMedia && pin.heroKind === "video") return { kind: "video-placeholder" };
  const image = pinImageUrl(pin);
  if (image && pin.hasImage) return { kind: "image", src: image, alt: pin.title ?? pin.url ?? "pin" };
  return { kind: "none" };
}

export function toPinCard(pin: Pin): PinCardData {
  const href = pin.finalUrl ?? pin.url;
  return {
    id: pin.id,
    title: pin.title ?? pin.url ?? "Untitled pin",
    description: pin.description,
    note: pin.note,
    tags: pin.tags,
    hero: heroOf(pin),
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
  const hero = heroOf(pin);
  const media = hero.kind === "image" || hero.kind === "video" ? hero : null;
  return {
    title: pin.title ?? pin.url ?? "Untitled pin",
    description: pin.description,
    note: pin.note,
    hero: media,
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

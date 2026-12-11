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
  if (pin.hasMedia && pin.mediaContentType?.startsWith("video/")) return { kind: "video", src: pinMediaUrl(pin) };
  if (pin.hasMedia) return { kind: "image", src: pinMediaUrl(pin), alt: pin.title ?? "pin media" };
  if (pin.heroKind === "video") return { kind: "video-placeholder" };
  if (pin.hasImage) return { kind: "image", src: pinImageUrl(pin), alt: pin.title ?? pin.url ?? "pin" };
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
    faviconSrc: pin.hasFavicon ? pinFaviconUrl(pin) : null,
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
    faviconSrc: pin.hasFavicon ? pinFaviconUrl(pin) : null,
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
    faviconSrc: b.hasFavicon ? bookmarkFaviconUrl(b) : null,
  };
}

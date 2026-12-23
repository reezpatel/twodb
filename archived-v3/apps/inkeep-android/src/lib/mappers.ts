import { InkeepConsoleBoardsScreen, type PinCardData, type PinMedia } from "@twodb/blocks";
import { pinHostLabel } from "@twodb/blocks";
import type { Pin } from "./types";

/** Map native HTTP DTOs to the same controlled pin-list model used by Console. */
export function toAndroidPinCard(pin: Pin): PinCardData {
  const assets: PinMedia[] = (pin.assets ?? []).flatMap((asset) =>
    asset.url
      ? [
          {
            id: asset.id,
            kind: asset.kind,
            src: asset.url,
            alt: pin.title ?? "Pin media",
            fileName: asset.fileName ?? undefined,
            size: asset.size,
            contentType: asset.contentType,
          },
        ]
      : [],
  );
  if (assets.length === 0 && pin.mediaUrl) {
    assets.push({
      id: `media-${pin.id}`,
      kind: pin.mediaContentType?.startsWith("video/") ? "video" : "image",
      src: pin.mediaUrl,
      alt: pin.title ?? "Pin media",
    });
  }
  if (assets.length === 0 && pin.imageUrl) assets.push({ id: `preview-${pin.id}`, kind: "image", src: pin.imageUrl, alt: pin.title ?? pin.url ?? "Pin" });
  const href = pin.finalUrl ?? pin.url;
  const date = new Date(pin.createdAt);
  return {
    id: pin.id,
    title: pin.title ?? pin.url ?? "Untitled pin",
    description: pin.description,
    note: pin.note,
    tags: pin.tags,
    assets,
    href,
    hostLabel: pinHostLabel(pin.siteName, href),
    faviconSrc: pin.hasFavicon ? pin.faviconUrl : null,
    addedAt: Number.isNaN(date.getTime()) ? pin.createdAt : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }),
    failed: pin.status === "error",
    failedReason: pin.fetchError,
  };
}

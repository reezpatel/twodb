import { Globe, Loader2 } from "lucide-react";

import { Text } from "../ui/text/text";

import { Badge } from "../design-elements/atoms/badge/badge";
import { DescriptionList } from "../ui/description-list/description-list";
import { MediaCarousel, type MediaCarouselItem } from "../ui/media-carousel/media-carousel";

export type PinMedia = MediaCarouselItem;

export interface PinDetailData {
  title: string;
  description?: string | null;
  note?: string | null;
  /** Uploaded assets in display order, shown as a carousel (nothing when empty). */
  assets: PinMedia[];
  faviconSrc?: string | null;
  url?: string | null;
  site?: string | null;
  status: string;
  tags: string[];
  error?: string | null;
  addedAt?: string;
}

/** Read-only body of the pin dialog: text and properties. */
function PinDetail({ pin, showTitle = true }: { pin: PinDetailData; showTitle?: boolean }) {
  return (
    <div data-slot="pin-detail" className="grid gap-3">
      {showTitle && pin.assets.length > 0 ? <MediaCarousel items={pin.assets} size="lg" label={pin.title} className="rounded-lg" /> : null}
      {showTitle ? (
        <Text as="h2" variant="heading" weight="medium">
          {pin.title}
        </Text>
      ) : null}
      {pin.description ? <p className="text-sm leading-relaxed text-ink-muted">{pin.description}</p> : null}
      {pin.error ? <p className="text-sm text-destructive">{pin.error}</p> : null}
      {pin.note ? <p className="rounded-md bg-stone px-2 py-1 text-sm leading-relaxed text-ink-muted italic">“{pin.note}”</p> : null}
      {pin.faviconSrc ? (
        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <img src={pin.faviconSrc} alt="site favicon" className="size-4 rounded-sm" />
          <span>Favicon</span>
        </div>
      ) : null}
      <DescriptionList
        items={[
          {
            label: "URL",
            value: pin.url ? (
              <a href={pin.url} target="_blank" rel="noreferrer" className="break-all text-ion-deep hover:underline">
                {pin.url}
              </a>
            ) : (
              "—"
            ),
          },
          { label: "Site", value: pin.site ?? "—" },
          { label: "Status", value: pin.status },
          {
            label: "Tags",
            value: pin.tags.length ? (
              <span className="flex flex-wrap gap-1">
                {pin.tags.map((t) => (
                  <Badge key={t}>#{t}</Badge>
                ))}
              </span>
            ) : (
              "—"
            ),
          },
          { label: "Added", value: pin.addedAt },
        ]}
      />
    </div>
  );
}

export interface LinkPreviewProps {
  status: "idle" | "loading" | "ok" | "error";
  title?: string | null;
  description?: string | null;
  siteName?: string | null;
  imageSrc?: string | null;
  faviconSrc?: string | null;
  error?: string | null;
}

/** Live link-metadata preview shown while adding a pin. */
function LinkPreview({ status, title, description, siteName, imageSrc, faviconSrc, error }: LinkPreviewProps) {
  if (status === "idle") return null;
  if (status === "loading")
    return (
      <div className="flex items-center gap-2 rounded-lg border border-outline bg-stone p-3 text-sm text-ink-muted">
        <Loader2 className="size-4 animate-spin" /> Fetching link preview…
      </div>
    );
  if (status === "error")
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        Couldn’t fetch this link: {error}. You can still save it.
      </div>
    );
  return (
    <div className="flex gap-3 overflow-hidden rounded-lg border border-outline bg-stone p-3">
      {imageSrc ? (
        <img src={imageSrc} alt="" className="h-20 w-24 shrink-0 rounded-md object-cover" />
      ) : (
        <div className="flex h-16 w-24 shrink-0 items-center justify-center rounded-md bg-paper text-ink-muted">
          <Globe className="size-5" />
        </div>
      )}
      <div className="min-w-0">
        <p className="line-clamp-1 text-sm font-semibold text-ink">{title}</p>
        {description ? <p className="line-clamp-2 text-xs text-ink-muted">{description}</p> : null}
        <p className="mt-0.5 flex items-center gap-1 text-xs text-ink-muted">
          {faviconSrc ? <img src={faviconSrc} alt="" className="size-3 rounded-sm" /> : null}
          {siteName}
        </p>
      </div>
    </div>
  );
}

export { PinDetail, LinkPreview };

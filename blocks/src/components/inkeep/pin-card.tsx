import { Clapperboard, ExternalLink, Globe, Pencil, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import { Badge } from "../design-elements/atoms/badge/badge";
import { IconButton } from "../ui/icon-button/icon-button";

export type PinHero = { kind: "image"; src: string; alt: string } | { kind: "video"; src: string } | { kind: "video-placeholder" } | { kind: "none" };

export interface PinCardData {
  id: string;
  title: string;
  description?: string | null;
  note?: string | null;
  tags: string[];
  hero: PinHero;
  href?: string | null;
  hostLabel: string;
  faviconSrc?: string | null;
  failed?: boolean;
  failedReason?: string | null;
}

export interface PinCardProps {
  pin: PinCardData;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onRefresh?: (id: string) => void;
  onDelete: (id: string) => void;
}

function Hero({ hero }: { hero: PinHero }) {
  if (hero.kind === "image") return <img src={hero.src} alt={hero.alt} className="w-full object-cover" loading="lazy" />;
  if (hero.kind === "video") return <video src={hero.src} className="w-full object-cover" muted playsInline preload="metadata" />;
  if (hero.kind === "video-placeholder")
    return (
      <div className="flex h-40 w-full flex-col items-center justify-center gap-2 bg-stone text-ink-muted">
        <Clapperboard className="size-8" />
        <span className="text-[11px] tracking-wide uppercase">video</span>
      </div>
    );
  return (
    <div className="flex h-28 w-full items-center justify-center bg-stone text-ink-muted">
      <Globe className="size-8" />
    </div>
  );
}

/** Masonry card for a pinned link or media item. */
function PinCard({ pin, onOpen, onEdit, onRefresh, onDelete }: PinCardProps) {
  return (
    <div data-slot="pin-card" className="group mb-4 cursor-pointer break-inside-avoid overflow-hidden rounded-xl border border-outline bg-paper shadow-sm transition-shadow hover:shadow-md" onClick={() => onOpen(pin.id)}>
      <Hero hero={pin.hero} />
      <div className="flex flex-col gap-1.5 p-3">
        <span className="line-clamp-2 text-sm leading-snug font-semibold text-ink">{pin.title}</span>
        {pin.description ? <p className="line-clamp-3 text-xs leading-relaxed text-ink-muted">{pin.description}</p> : null}
        {pin.tags.length > 0 ? (
          <span className="flex flex-wrap gap-1">
            {pin.tags.slice(0, 4).map((t) => (
              <Badge key={t}>#{t}</Badge>
            ))}
            {pin.tags.length > 4 ? <span className="text-[10px] text-ink-muted">+{pin.tags.length - 4}</span> : null}
          </span>
        ) : null}
        {pin.note ? <p className="rounded-md bg-stone px-2 py-1 text-xs leading-relaxed text-ink-muted italic">“{pin.note}”</p> : null}
        {pin.failed ? (
          <p className="flex items-center gap-1 text-xs text-destructive" title={pin.failedReason ?? undefined}>
            <TriangleAlert className="size-3.5 shrink-0" /> metadata fetch failed
          </p>
        ) : null}
        <div className="mt-1 flex items-center gap-1.5">
          {pin.faviconSrc ? <img src={pin.faviconSrc} alt="" className="size-3.5 rounded-sm" loading="lazy" /> : null}
          {pin.href ? (
            <a
              href={pin.href}
              target="_blank"
              rel="noreferrer"
              className="flex min-w-0 flex-1 items-center gap-1 truncate text-xs text-ink-muted hover:text-ion-deep hover:underline"
              title={`Open ${pin.href}`}
              onClick={(e) => e.stopPropagation()}
            >
              <span className="truncate">{pin.hostLabel}</span>
              <ExternalLink className="size-3 shrink-0" />
            </a>
          ) : (
            <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">media pin</span>
          )}
          <span className="hidden shrink-0 gap-0.5 group-hover:flex" onClick={(e) => e.stopPropagation()}>
            {pin.href && onRefresh ? (
              <IconButton label="Refresh metadata" size="sm" onClick={() => onRefresh(pin.id)}>
                <RefreshCw />
              </IconButton>
            ) : null}
            <IconButton label="Edit pin" size="sm" onClick={() => onEdit(pin.id)}>
              <Pencil />
            </IconButton>
            <IconButton label="Delete pin" size="sm" variant="danger" onClick={() => onDelete(pin.id)}>
              <Trash2 />
            </IconButton>
          </span>
        </div>
      </div>
    </div>
  );
}

export interface PinGridProps extends Omit<PinCardProps, "pin"> {
  pins: PinCardData[];
  loading?: boolean;
  error?: string | null;
  emptyTitle: string;
  emptyAction?: React.ReactNode;
}

/** Masonry (CSS columns) of PinCards with loading/error/empty states. */
function PinGrid({ pins, loading, error, emptyTitle, emptyAction, ...handlers }: PinGridProps) {
  if (loading && pins.length === 0) return <div className="flex flex-1 items-center justify-center p-10 text-sm text-ink-muted">Loading pins…</div>;
  if (error) return <div className="flex flex-1 items-center justify-center p-10 text-sm text-destructive">{error}</div>;
  if (pins.length === 0)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
        <p className="text-sm text-ink-muted">{emptyTitle}</p>
        {emptyAction}
      </div>
    );
  return (
    <div className="flex-1 overflow-y-auto p-5">
      <div className="columns-2 gap-4 sm:columns-3 lg:columns-4 2xl:columns-5">
        {pins.map((pin) => (
          <PinCard key={pin.id} pin={pin} {...handlers} />
        ))}
      </div>
    </div>
  );
}

export { PinCard, PinGrid };

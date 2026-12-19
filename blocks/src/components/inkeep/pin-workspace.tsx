import type { ReactNode } from "react";
import { ExternalLink, Globe, Pencil, RefreshCw, Trash2, TriangleAlert, X } from "lucide-react";
import { Badge } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";
import { SidePanel } from "../compounds/panel/Panel";
import { IconButton } from "../ui/icon-button/icon-button";
import { Text } from "../ui/text/text";
import { cn } from "../../lib/utils";
import { useLargeViewport } from "../appshell/use-large-viewport";
import type { PinCardData } from "./pin-card";
import { PinDetail, type PinDetailData } from "./pin-detail";

export interface PinListItemProps {
  pin: PinCardData;
  selected?: boolean;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onRefresh?: (id: string) => void;
  onDelete: (id: string) => void;
}

/** Compact row: 4:3 media on the left and the pin's content on its right. */
export function PinListItem({ pin, selected = false, onOpen, onEdit, onRefresh, onDelete }: PinListItemProps) {
  const media = pin.assets.find((asset) => asset.kind === "image" || asset.kind === "video");
  return (
    <article
      data-slot="pin-list-item"
      className={cn("group flex min-w-0 border-b border-outline/60 transition-colors", selected ? "bg-stone" : "hover:bg-stone/50")}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-start gap-3 rounded-sm text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"
        onClick={() => onOpen(pin.id)}
        aria-label={`Open ${pin.title}`}
        aria-pressed={selected}
      >
        <div className="relative aspect-[4/3] w-28 shrink-0 self-stretch overflow-hidden bg-stone sm:w-32">
          {media ? (
            media.kind === "image" ? (
              <img src={media.src} alt={media.alt ?? pin.title} className="h-full w-full object-cover" loading="lazy" />
            ) : (
              <video src={media.src} className="h-full w-full object-cover" muted playsInline preload="metadata" aria-label={media.alt ?? pin.title} />
            )
          ) : (
            <span className="flex h-full items-center justify-center text-ink-muted">
              <Globe className="size-5" strokeWidth={1.5} />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1 py-3 pl-3">
          <Text weight="medium" className="line-clamp-2">
            {pin.title}
          </Text>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-ink-muted">
            {pin.faviconSrc ? <img src={pin.faviconSrc} alt="" className="size-3.5 rounded-sm" /> : null}
            <span className="truncate">{pin.hostLabel}</span>
          </div>
          {pin.description ? (
            <Text variant="hint" className="mt-2 line-clamp-2">
              {pin.description}
            </Text>
          ) : null}
          {pin.tags.length ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {pin.tags.slice(0, 4).map((tag) => (
                <Badge key={tag} size="sm">
                  #{tag}
                </Badge>
              ))}
            </div>
          ) : null}
          {pin.failed ? (
            <Text variant="hint" className="mt-2 flex items-center gap-1 text-destructive" title={pin.failedReason ?? undefined}>
              <TriangleAlert className="size-3.5 shrink-0" /> Metadata fetch failed
            </Text>
          ) : null}
        </div>
      </button>
      <div className="flex shrink-0 items-start gap-0.5 py-3 pr-2 pl-1 opacity-100 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 lg:opacity-0">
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
      </div>
    </article>
  );
}

export interface PinWorkspaceProps {
  pins: PinCardData[];
  selectedPin?: (PinDetailData & { id: string }) | null;
  selectedPinId?: string | null;
  selectedPinLoading?: boolean;
  selectedPinError?: string | null;
  onRetrySelectedPin?: () => void;
  loading?: boolean;
  error?: string | null;
  emptyTitle: string;
  emptyAction?: ReactNode;
  filters?: ReactNode;
  onOpenPin: (id: string) => void;
  onClosePin: () => void;
  onEditPin: (id: string) => void;
  onRefreshPin?: (id: string) => void;
  onDeletePin: (id: string) => void;
}

/** Desktop list with a resizable inspector; small screens show details as a page. */
export function PinWorkspace({
  pins,
  selectedPin,
  selectedPinId = selectedPin?.id,
  selectedPinLoading = false,
  selectedPinError,
  onRetrySelectedPin,
  loading,
  error,
  emptyTitle,
  emptyAction,
  filters,
  onOpenPin,
  onClosePin,
  onEditPin,
  onRefreshPin,
  onDeletePin,
}: PinWorkspaceProps) {
  const isLarge = useLargeViewport();
  const detailOpen = Boolean(selectedPinId);
  if (!isLarge && detailOpen) {
    return (
      <PinDetailContent
        pin={selectedPin}
        pinId={selectedPinId}
        loading={selectedPinLoading}
        error={selectedPinError}
        onRetry={onRetrySelectedPin}
        onClose={onClosePin}
        onEdit={onEditPin}
        onRefresh={onRefreshPin}
        onDelete={onDeletePin}
        mobile
      />
    );
  }
  return (
    <div data-slot="pin-workspace" className="relative flex min-h-0 flex-1 overflow-hidden">
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Pins">
        {filters}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading && pins.length === 0 ? (
            <Text variant="muted" className="p-8 text-center">
              Loading pins…
            </Text>
          ) : null}
          {error ? (
            <Text variant="danger" role="alert" className="p-8 text-center">
              {error}
            </Text>
          ) : null}
          {!loading && !error && pins.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-8 text-center">
              <Text variant="muted">{emptyTitle}</Text>
              {emptyAction}
            </div>
          ) : null}
          {!error
            ? pins.map((pin) => (
                <PinListItem
                  key={pin.id}
                  pin={pin}
                  selected={selectedPinId === pin.id}
                  onOpen={onOpenPin}
                  onEdit={onEditPin}
                  onRefresh={onRefreshPin}
                  onDelete={onDeletePin}
                />
              ))
            : null}
        </div>
      </section>
      <SidePanel
        open={detailOpen}
        side="right"
        defaultWidth={380}
        minWidth={280}
        maxWidth={560}
        resizable
        resizeLabel="Resize pin details"
        className="border-l border-outline bg-paper"
        aria-label="Pin details"
      >
        {detailOpen ? (
          <PinDetailContent
            pin={selectedPin}
            pinId={selectedPinId}
            loading={selectedPinLoading}
            error={selectedPinError}
            onRetry={onRetrySelectedPin}
            onClose={onClosePin}
            onEdit={onEditPin}
            onRefresh={onRefreshPin}
            onDelete={onDeletePin}
          />
        ) : null}
      </SidePanel>
    </div>
  );
}

interface PinDetailContentProps {
  pin?: (PinDetailData & { id: string }) | null;
  pinId?: string | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onClose: () => void;
  onEdit: (id: string) => void;
  onRefresh?: (id: string) => void;
  onDelete: (id: string) => void;
  onOpenUrl?: (url: string) => void;
  mobile?: boolean;
}

/** Shared detail content and actions, without choosing an overlay or navigation model. */
function PinDetailContent({ pin, pinId, loading, error, onRetry, onClose, onEdit, onRefresh, onDelete, onOpenUrl, mobile = false }: PinDetailContentProps) {
  const openUrl = (url: string) => {
    if (onOpenUrl) onOpenUrl(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  };
  return (
    <div data-slot={mobile ? "mobile-pin-detail" : "pin-inspector"} className="flex h-full min-h-0 flex-1 flex-col bg-paper">
      <header className="flex shrink-0 items-start gap-3 border-b border-outline p-4">
        <div className="min-w-0 flex-1">
          <Text as="h2" weight="medium" className="line-clamp-2">
            {pin?.title ?? (loading ? "Loading pin…" : "Pin unavailable")}
          </Text>
          <Text variant="hint" className="mt-1">
            Pin details
          </Text>
        </div>
        <IconButton label={mobile ? "Back to pins" : "Close pin details"} size="sm" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {pin ? (
          <PinDetail pin={pin} />
        ) : loading ? (
          <Text variant="muted" role="status">
            Loading pin details…
          </Text>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <Text variant="danger" role="alert">
              {error ?? "This pin could not be found. It may have been deleted."}
            </Text>
            {onRetry ? (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                Try again
              </Button>
            ) : null}
          </div>
        )}
      </div>
      <footer className="flex shrink-0 flex-wrap gap-2 border-t border-outline bg-elevation-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {pin?.url ? (
          <Button variant="outline" size="sm" onClick={() => openUrl(pin.url!)}>
            <ExternalLink /> Open
          </Button>
        ) : null}
        {pin ? (
          <>
            <Button variant="secondary" size="sm" onClick={() => onEdit(pin.id)}>
              <Pencil /> Edit
            </Button>
            {onRefresh && pin.url ? (
              <Button variant="ghost" size="sm" onClick={() => onRefresh(pin.id)}>
                <RefreshCw /> Refresh
              </Button>
            ) : null}
          </>
        ) : null}
        <Button variant="ghost" size="sm" disabled={!pinId} onClick={() => pinId && onDelete(pinId)}>
          <Trash2 /> Delete
        </Button>
      </footer>
    </div>
  );
}

export interface MobilePinDetailScreenProps {
  pin: PinDetailData & { id: string };
  onBack: () => void;
  onEdit: (id: string) => void;
  onRefresh?: (id: string) => void;
  onDelete: (id: string) => void;
  onOpenUrl?: (url: string) => void;
}

/** Native mobile details page; the parent owns the header and history stack. */
export function MobilePinDetailScreen({ pin, onBack, onEdit, onRefresh, onDelete, onOpenUrl }: MobilePinDetailScreenProps) {
  return <PinDetailContent pin={pin} onClose={onBack} onEdit={onEdit} onRefresh={onRefresh} onDelete={onDelete} onOpenUrl={onOpenUrl} mobile />;
}

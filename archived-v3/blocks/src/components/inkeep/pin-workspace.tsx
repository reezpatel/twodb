import { useEffect, useState, type ReactNode } from "react";
import { ExternalLink, Globe, Pencil, RefreshCw, Trash2, TriangleAlert, X } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { MenuButton } from "../design-elements/atoms/menu-button/menu-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../design-elements/atoms/tabs/tabs";
import { PdfViewer } from "../ui/pdf-viewer/pdf-viewer";
import { MediaCarousel } from "../ui/media-carousel/media-carousel";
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

/** List row: title, description and date on the left; a portrait 3:4 preview on the right. */
export function PinListItem({ pin, selected = false, onOpen, onEdit, onRefresh, onDelete }: PinListItemProps) {
  const media = pin.assets.find((asset) => asset.kind === "image" || asset.kind === "video");
  return (
    <article
      data-slot="pin-list-item"
      className={cn("group flex min-w-0 border-b border-outline/60 transition-colors", selected ? "bg-stone" : "hover:bg-stone/50")}
    >
      <div className="flex min-w-0 flex-1 gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-3 py-4 pl-4">
          <button type="button" className="text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => onOpen(pin.id)}>
            <Text weight="medium" className="truncate pr-2 text-[15px] lg:text-sm">
              {pin.title}
            </Text>
          </button>
          {pin.description ? (
            <Text variant="hint" className="line-clamp-2 pr-2 text-[13px] lg:text-sm">
              {pin.description}
            </Text>
          ) : null}
          {pin.failed ? (
            <Text variant="hint" className="flex items-center gap-1 text-destructive" title={pin.failedReason ?? undefined}>
              <TriangleAlert className="size-3.5 shrink-0" /> Metadata fetch failed
            </Text>
          ) : null}
          <div className="mt-auto flex min-w-0 items-center gap-1.5 text-xs text-ink-muted" title={pin.hostLabel}>
            {pin.faviconSrc ? <img src={pin.faviconSrc} alt="" className="size-3.5 shrink-0 rounded-sm" /> : null}
            {pin.addedAt ? <time className="shrink-0">{pin.addedAt}</time> : null}
          </div>
          <div className="mt-2 hidden justify-end lg:flex">
            <div className="flex gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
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
          </div>
        </div>
        <button
          type="button"
          className="relative aspect-[3/4] w-28 shrink-0 self-start overflow-hidden bg-stone text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep sm:w-32"
          onClick={() => onOpen(pin.id)}
          aria-label={`Open ${pin.title}`}
          aria-pressed={selected}
        >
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
        </button>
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
  onRetry?: () => void;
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
  onRetry,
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
            <div className="flex flex-col items-center gap-3 p-8 text-center" role="alert">
              <Text variant="danger">{error}</Text>
              {onRetry ? (
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  Retry
                </Button>
              ) : null}
            </div>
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
        defaultWidth={480}
        minWidth={360}
        maxWidth={720}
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
function PinDetailContent({ pin, loading, error, onRetry, onClose, onEdit, onRefresh, onDelete, onOpenUrl, mobile = false }: PinDetailContentProps) {
  const [tab, setTab] = useState("summary");
  useEffect(() => setTab("summary"), [pin?.id]);
  const openUrl = (url: string) => {
    if (onOpenUrl) onOpenUrl(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  };
  const pdf = pin?.assets.find((asset) => asset.contentType === "application/pdf" || asset.fileName?.toLowerCase().endsWith(".pdf"));
  const video = pin?.assets.find((asset) => asset.kind === "video");
  const attachments = pin?.assets ?? [];
  const hasMediaTab = Boolean(pdf || video);
  const actions = pin
    ? [
        { id: "edit", label: "Edit pin", icon: <Pencil />, onSelect: () => onEdit(pin.id) },
        ...(onRefresh && pin.url ? [{ id: "refresh", label: "Refresh metadata", icon: <RefreshCw />, onSelect: () => onRefresh(pin.id) }] : []),
        { id: "delete", label: "Delete pin", icon: <Trash2 />, destructive: true, onSelect: () => onDelete(pin.id) },
      ]
    : [];
  return (
    <div data-slot={mobile ? "mobile-pin-detail" : "pin-inspector"} className="flex h-full min-h-0 flex-1 flex-col bg-paper">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-outline px-3">
        <IconButton label={mobile ? "Back to pins" : "Close pin details"} size="sm" onClick={onClose}>
          <X />
        </IconButton>
        <div className="min-w-0 flex-1" />
        {pin?.url ? (
          <Button variant="ghost" size="sm" onClick={() => openUrl(pin.url!)}>
            <ExternalLink /> Open
          </Button>
        ) : null}
        {pin ? <MenuButton aria-label="Pin actions" items={actions} /> : null}
      </header>
      {pin ? (
        hasMediaTab ? (
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
            <TabsList variant="line" size="md" className="shrink-0 px-4" aria-label="Pin content">
              <TabsTrigger value="summary">Summary</TabsTrigger>
              {pdf ? <TabsTrigger value="document">Document</TabsTrigger> : null}
              {video ? <TabsTrigger value="video">Video</TabsTrigger> : null}
            </TabsList>
            <TabsContent value="summary" className="min-h-0 flex-1 overflow-y-auto p-4">
              <PinSummary pin={pin} attachments={attachments} />
            </TabsContent>
            {pdf ? (
              <TabsContent value="document" className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
                <PdfViewer src={pdf.src} title={pdf.fileName ?? pdf.alt ?? "Document"} />
              </TabsContent>
            ) : null}
            {video ? (
              <TabsContent value="video" className="min-h-0 flex-1 overflow-y-auto p-4">
                <video
                  src={video.src}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-full min-h-48 w-full rounded-lg bg-black object-contain"
                  aria-label={video.alt ?? pin.title}
                />
              </TabsContent>
            ) : null}
          </Tabs>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <PinSummary pin={pin} attachments={attachments} />
          </div>
        )
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {loading ? (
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
      )}
    </div>
  );
}

function PinSummary({ pin, attachments }: { pin: PinDetailData & { id: string }; attachments: PinDetailData["assets"] }) {
  return (
    <div className="grid gap-4">
      {attachments.length ? <MediaCarousel items={attachments} size="lg" label={pin.title} className="rounded-lg" /> : null}
      <Text as="h2" variant="heading" weight="medium">
        {pin.title}
      </Text>
      <PinDetail pin={{ ...pin, assets: [] }} showTitle={false} />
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

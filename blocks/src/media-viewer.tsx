import * as React from "react";
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { IconButton } from "./icon-button";
import { cn } from "./utils";

export interface ViewedMedia {
  id: string;
  name: string;
  kind: "picture" | "video";
  /** Missing while it is loaded. */
  src?: string;
  blurred?: string;
  failed?: boolean;
  width?: number | null;
  height?: number | null;
}
export interface MediaViewerProps {
  item: ViewedMedia;
  /** Such as who sent it, and when. */
  title: string;
  description?: string;
  onClose: () => void;
  onSave?: () => void;
  onBefore?: () => void;
  onAfter?: () => void;
  actions?: React.ReactNode;
}

/** A picture or video over the whole window. Pictures get larger with a click, the wheel or two fingers. */
export function MediaViewer({ item, title, description, onClose, onSave, onBefore, onAfter, actions }: MediaViewerProps) {
  const [zoom, setZoom] = React.useState(1);
  const [at, setAt] = React.useState({ x: 0, y: 0 });
  const fingers = React.useRef(new Map<number, { x: number; y: number }>());
  const moved = React.useRef(false);
  React.useEffect(() => (setZoom(1), setAt({ x: 0, y: 0 })), [item.id]);
  const to = (z: number) => {
    const next = Math.min(5, Math.max(1, z));
    setZoom(next);
    if (next === 1) setAt({ x: 0, y: 0 });
  };
  return (
    <DialogPrimitive.Root open onOpenChange={onClose}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-slot="media-viewer"
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" && item.kind === "picture") onBefore?.();
            if (e.key === "ArrowRight" && item.kind === "picture") onAfter?.();
            if (e.key === "+") to(zoom * 1.5);
            if (e.key === "-") to(zoom / 1.5);
          }}
          className="typ-inverse fixed inset-0 z-50 flex flex-col bg-black outline-none"
        >
          <div className="z-10 flex shrink-0 items-center gap-2 bg-black/80 px-3 py-2">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="typ-body-bold truncate ">{title}</DialogPrimitive.Title>
              {description ? <p className="typ-hint-inverse truncate ">{description}</p> : null}
            </div>
            {actions}
            {onSave ? (
              <IconButton label="Save the file" variant="overlay" size="lg" onClick={onSave}>
                <Download />
              </IconButton>
            ) : null}
            <IconButton label="Close" variant="overlay" size="lg" onClick={onClose}>
              <X />
            </IconButton>
          </div>
          <div
            className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden"
            onWheel={(e) => item.kind === "picture" && to(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))}
            onPointerDown={(e) => {
              fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              moved.current = false;
            }}
            onPointerMove={(e) => {
              const before = fingers.current.get(e.pointerId);
              if (!before || item.kind !== "picture") return;
              const here = { x: e.clientX, y: e.clientY };
              const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
              if (Math.hypot(here.x - before.x, here.y - before.y) > 2) moved.current = true;
              if (other) to((zoom * Math.hypot(here.x - other.x, here.y - other.y)) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y)));
              else if (zoom > 1) setAt((a) => ({ x: a.x + here.x - before.x, y: a.y + here.y - before.y }));
              fingers.current.set(e.pointerId, here);
            }}
            onPointerUp={(e) => fingers.current.delete(e.pointerId)}
            onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
            onPointerLeave={(e) => fingers.current.delete(e.pointerId)}
          >
            {item.failed ? (
              <p className="typ-body ">This file cannot be shown.</p>
            ) : item.kind === "video" ? (
              item.src ? (
                <video key={item.id} src={item.src} controls autoPlay playsInline className="max-h-full max-w-full" aria-label={item.name} />
              ) : (
                <p className="typ-body ">Loading…</p>
              )
            ) : item.src || item.blurred ? (
              <img
                key={item.id}
                src={item.src ?? item.blurred}
                alt={item.name}
                draggable={false}
                onClick={() => moved.current || to(zoom > 1 ? 1 : 2.5)}
                style={{ transform: `translate(${at.x}px, ${at.y}px) scale(${zoom})`, ...(!item.src && item.width && item.height ? { width: item.width, aspectRatio: `${item.width} / ${item.height}` } : {}) }}
                className={cn("max-h-full max-w-full object-contain", zoom > 1 ? "cursor-zoom-out" : "cursor-zoom-in transition-transform")}
              />
            ) : (
              <p className="typ-body ">Loading…</p>
            )}
          </div>
          {onBefore ? (
            <span role="presentation" className="absolute top-1/2 left-2 z-10">
              <IconButton label="The one before" variant="overlay" size="xl" onClick={onBefore}>
                <ChevronLeft />
              </IconButton>
            </span>
          ) : null}
          {onAfter ? (
            <span role="presentation" className="absolute top-1/2 right-2 z-10">
              <IconButton label="The next one" variant="overlay" size="xl" onClick={onAfter}>
                <ChevronRight />
              </IconButton>
            </span>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

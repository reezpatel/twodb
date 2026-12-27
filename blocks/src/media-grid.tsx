import * as React from "react";
import { ImageOff, Loader2, Play, RotateCw, X } from "lucide-react";
import { clock } from "./voice";
import { cn } from "./utils";

export interface MediaTileProps {
  name: string;
  kind: "picture" | "video";
  /** The picture, or one of the video. Missing while it is loaded. */
  src?: string;
  /** Shown until then: a very small picture. */
  blurred?: string;
  width?: number | null;
  height?: number | null;
  millis?: number | null;
  /** From 0 to 1 while it is sent. */
  progress?: number;
  /** It could not be sent or loaded. */
  failed?: boolean;
  /** Not sent by its author yet. */
  waiting?: boolean;
  onOpen?: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
}

function Tile({ name, kind, src, blurred, millis, progress, failed, waiting, onOpen, onRetry, onCancel, style, className }: MediaTileProps & { style?: React.CSSProperties; className?: string }) {
  const busy = progress !== undefined && !failed;
  return (
    <div data-slot="media-tile" style={style} className={cn("relative min-h-0 min-w-0 overflow-hidden bg-ink/[0.08]", className)}>
      {blurred ? <img src={blurred} alt="" className="absolute inset-0 size-full object-cover" /> : null}
      <button type="button" disabled={!onOpen} aria-label={`${kind === "video" ? "Play" : "Open"} ${name}`} onClick={onOpen} className="absolute inset-0 flex size-full items-center justify-center outline-none focus-visible:shadow-[inset_0_0_0_3px_var(--ion-deep)]">
        {src ? <img src={src} alt="" className="size-full animate-in object-cover fade-in-0" /> : null}
        {kind === "video" && !busy && !failed ? (
          <span role="presentation" className="absolute flex size-12 items-center justify-center rounded-full bg-black/60 typ-inverse [&_svg]:size-6">
            <Play aria-hidden />
          </span>
        ) : null}
        {!src && (failed || waiting) ? (
          <span className="typ-hint-inverse absolute flex max-w-full flex-col items-center gap-1 rounded-md bg-black/70 px-2 py-1 [&_svg]:size-4">
            {failed ? <ImageOff aria-hidden /> : <Loader2 aria-hidden className="animate-spin" />}
            {failed ? "Not available" : "Not here yet"}
          </span>
        ) : null}
      </button>
      {millis ? <span className="typ-hint-inverse pointer-events-none absolute bottom-1.5 left-1.5 rounded-sm bg-black/70 px-1.5 leading-4 ">{clock(millis)}</span> : null}
      {busy || (failed && onRetry) ? (
        <span className="typ-hint-inverse absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded-full bg-black/70 py-0.5 pr-0.5 pl-2 ">
          {busy ? (
            <span role="progressbar" aria-label={`Sending ${name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} className="typ-body tabular-nums">
              {Math.round(progress * 100)}%
            </span>
          ) : (
            <button type="button" aria-label={`Send ${name} again`} onClick={onRetry} className="flex items-center gap-1 pr-1.5 outline-none focus-visible:outline-2 focus-visible:outline-white [&_svg]:size-3.5">
              <RotateCw aria-hidden /> Again
            </button>
          )}
          {onCancel ? (
            <button type="button" aria-label={`Do not send ${name}`} onClick={onCancel} className="flex size-6 items-center justify-center rounded-full outline-none hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white [&_svg]:size-3.5">
              <X aria-hidden />
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** One picture has its own shape, so nothing moves when it arrives. */
function sizeOf({ width, height }: MediaTileProps) {
  const [w, h] = [width || 4, height || 3];
  const ratio = Math.min(2.4, Math.max(0.6, w / h));
  const wide = Math.min(360, Math.max(180, Math.min(w, 340 * ratio, 360)));
  return { width: wide, aspectRatio: String(ratio) };
}

/** Pictures and videos of one message. From the fifth on, only the number is shown. */
export function MediaGrid({ items, onMore }: { items: (MediaTileProps & { id: string })[]; onMore?: () => void }) {
  if (items.length === 1) return <Tile {...items[0]!} style={sizeOf(items[0]!)} className="max-w-full rounded-[10px]" />;
  const shown = items.slice(0, 4);
  return (
    <div data-slot="media-grid" className="grid aspect-square w-80 max-w-full grid-cols-2 gap-0.5 overflow-hidden rounded-[10px]">
      {shown.map((t, i) => (
        <div key={t.id} className={cn("relative grid", shown.length === 2 && "row-span-2", shown.length === 3 && i === 0 && "row-span-2")}>
          {/* Below the number, it cannot be pressed. */}
          <div className="grid" inert={i === 3 && items.length > 4}>
            <Tile {...t} />
          </div>
          {i === 3 && items.length > 4 ? (
            <button type="button" aria-label={`Show all ${items.length}`} onClick={onMore} className="typ-inverse absolute inset-0 flex items-center justify-center bg-black/60 outline-none focus-visible:shadow-[inset_0_0_0_3px_white]">
              +{items.length - 4}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
/** Many small ones, as in "Pictures" of a chat. */
export function MediaWall({ label, items }: { label: string; items: (MediaTileProps & { id: string })[] }) {
  return (
    <ul aria-label={label} data-slot="media-wall" className="grid grid-cols-[repeat(auto-fill,minmax(100px,1fr))] gap-1">
      {items.map((t) => (
        <li key={t.id} className="grid aspect-square overflow-hidden rounded-sm">
          <Tile {...t} />
        </li>
      ))}
    </ul>
  );
}

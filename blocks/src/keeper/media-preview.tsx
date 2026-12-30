import * as React from "react";
import { cn } from "../utils";

export interface KeeperMediaPreviewProps {
  src?: string;
  name: string;
  kind: "image" | "video";
}

/** The selected attachment, framed as landscape 4:3 or portrait 3:4, at most 400px tall. */
export function KeeperMediaPreview({ src, name, kind }: KeeperMediaPreviewProps) {
  const [portrait, setPortrait] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => { setPortrait(false); setFailed(false); }, [src]);
  if (!src || failed) return null;
  const shape = (width: number, height: number) => { if (width > 0 && height > 0) setPortrait(height > width); };
  return <div
    data-slot="keeper-media-preview"
    data-orientation={portrait ? "portrait" : "landscape"}
    className={cn("max-h-[400px] w-full overflow-hidden rounded-md border border-outline bg-elevation-2", portrait ? "mx-auto aspect-[3/4] max-w-[300px]" : "mx-auto aspect-[4/3] max-w-[533.333px]")}
  >
    {kind === "video"
      ? <video src={src} aria-label={name} controls playsInline preload="metadata" className="size-full max-h-[400px] object-contain" onError={() => setFailed(true)} onLoadedMetadata={(event) => shape(event.currentTarget.videoWidth, event.currentTarget.videoHeight)} />
      : <img src={src} alt={name} className="size-full max-h-[400px] object-contain" onError={() => setFailed(true)} onLoad={(event) => shape(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} />}
  </div>;
}

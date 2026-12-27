import { MediaViewer } from "@twodb/blocks";
import { useState } from "react";
import type { ImageInfo } from "../api/membrain.ts";
import type { Shown } from "../lib/nora.ts";
import { useShows } from "../parts/context.tsx";
import { useImage } from "./images.ts";

/** The images of one message over the whole window. */
export function Viewer({ image, message, onClose }: { image: ImageInfo; message: Shown; onClose: () => void }) {
  const show = useShows();
  const [at, setAt] = useState(Math.max(0, message.images.findIndex((i) => i.id === image.id)));
  const i = message.images[at] ?? image;
  const { src, failed } = useImage(i, false);
  return (
    <MediaViewer
      item={{ id: i.id, name: i.name, kind: "picture", src, failed }}
      title={message.nora ? "Nora" : "You"}
      description={`${show.full(message.at)} · ${i.name}`}
      onClose={onClose}
      onSave={src ? () => Object.assign(document.createElement("a"), { href: src, download: i.name }).click() : undefined}
      onBefore={at > 0 ? () => setAt(at - 1) : undefined}
      onAfter={at < message.images.length - 1 ? () => setAt(at + 1) : undefined}
    />
  );
}

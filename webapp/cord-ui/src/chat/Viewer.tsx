import { MediaViewer } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { AttachmentRow, MessageRow } from "../api/cord.ts";
import { blurredPicture } from "../lib/preview.ts";
import { useCord, usePeople, useRun, useShows, useStore } from "../parts/context.tsx";
import { fileLink, isVideo, saveFile, useAttachment } from "../parts/files.ts";

/** Pictures and videos over the whole window, with those before and after. */
export function Viewer({ start, all, onClose }: { start: AttachmentRow; all: { a: AttachmentRow; m: MessageRow }[]; onClose: () => void }) {
  const { host, me } = useCord();
  const { nameOf } = usePeople();
  const show = useShows();
  const run = useRun();
  const [id, setId] = useState(start.id);
  const at = all.findIndex((x) => x.a.id === id);
  const a = all[at]?.a ?? start;
  const m = all[at]?.m;
  const video = isVideo(a.kind);
  const picture = useAttachment(a, "large", !video);
  const upload = useStore((s) => s.uploads.get(a.id));
  // The browser loads only the part of a video that is seen.
  const link = useQuery({ queryKey: ["video", a.id], enabled: video, gcTime: 0, staleTime: Infinity, queryFn: async () => (upload && !upload.done ? URL.createObjectURL(upload.file.data) : fileLink(host, a)) });
  return (
    <MediaViewer
      item={{ id: a.id, name: a.name, kind: video ? "video" : "picture", src: video ? link.data : picture.src, failed: video ? !!link.error : picture.failed && !picture.src, blurred: blurredPicture(a.preview), width: a.width, height: a.height }}
      title={m ? (m.sender_id === me.user ? "You" : nameOf(m.sender_id)) : a.name}
      description={m ? `${show.full(m.sent_at)} · ${a.name}` : undefined}
      onClose={onClose}
      onSave={a.arrived || upload?.done ? () => run(() => saveFile(host, a)) : undefined}
      onBefore={at > 0 ? () => setId(all[at - 1]!.a.id) : undefined}
      onAfter={at >= 0 && at < all.length - 1 ? () => setId(all[at + 1]!.a.id) : undefined}
    />
  );
}

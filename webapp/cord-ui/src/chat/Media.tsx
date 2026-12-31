import { FileCard, IconButton, MediaGrid, Stack, VoicePlayer, type MediaTileProps } from "@twodb/blocks";
import { Download, RotateCw } from "lucide-react";
import { useMemo } from "react";
import type { AttachmentRow, MessageInfo } from "../api/cord.ts";
import { blurredPicture, loudness } from "../lib/preview.ts";
import { useCord, useRun, useStore } from "../parts/context.tsx";
import { fileLink, isPicture, isVideo, saveFile, useAttachment } from "../parts/files.ts";
import { useActions } from "./actions.tsx";

export const isMedia = (a: AttachmentRow) => isPicture(a.kind) || isVideo(a.kind);

/** What a tile needs to show one attachment. */
export function useTile(a: AttachmentRow, onOpen: () => void): MediaTileProps & { id: string } {
  const { store } = useCord();
  const { src, failed, waiting, progress, error } = useAttachment(a, "small");
  return {
    id: a.id, name: a.name, kind: isVideo(a.kind) ? "video" : "picture", src, failed, waiting, progress, blurred: blurredPicture(a.preview), width: a.width, height: a.height, millis: a.millis,
    onOpen: waiting || (error && !src) ? undefined : onOpen,
    onRetry: error ? () => void store.upload(a.id) : undefined,
  };
}
/** Hooks need a fixed number, so each number of pictures has a component. */
function Grid({ of }: { of: AttachmentRow[] }) {
  const actions = useActions();
  // The key below changes with the number, so the order of hooks stays.
  const items = of.map((a) => useTile(a, () => actions.view(a))); // eslint-disable-line react-hooks/rules-of-hooks
  return <MediaGrid items={items} onMore={() => actions.view(of[3]!)} />;
}

function OtherFile({ a }: { a: AttachmentRow }) {
  const { host, store } = useCord();
  const run = useRun();
  const upload = useStore((s) => s.uploads.get(a.id));
  const there = a.arrived || !!upload?.done;
  const save = () => run(() => saveFile(host, a));
  return (
    <FileCard
      name={a.name}
      kind={a.kind}
      size={a.size}
      appearance="raised"
      progress={upload && !upload.done && !upload.error ? upload.progress : undefined}
      error={upload?.error ?? (there || upload ? undefined : "Not here yet")}
      onOpen={there ? save : undefined}
      actions={
        upload?.error ? (
          <IconButton label={`Send ${a.name} again`} onClick={() => void store.upload(a.id)}>
            <RotateCw />
          </IconButton>
        ) : there ? (
          <IconButton label={`Save ${a.name}`} onClick={save}>
            <Download />
          </IconButton>
        ) : null
      }
    />
  );
}

/** Pictures and videos in a grid, everything else below. */
export function Attachments({ info }: { info: MessageInfo }) {
  const [media, others] = useMemo(() => [info.attachments.filter(isMedia), info.attachments.filter((a) => !isMedia(a))], [info.attachments]);
  return (
    <Stack gap="xs">
      {media.length ? <Grid key={media.length} of={media} /> : null}
      {others.map((a) => (
        <OtherFile key={a.id} a={a} />
      ))}
    </Stack>
  );
}
export function Voice({ a }: { a: AttachmentRow }) {
  const { host } = useCord();
  const upload = useStore((s) => s.uploads.get(a.id));
  const bars = useMemo(() => loudness(a.preview), [a.preview]);
  const load = async () => upload?.file.local ?? URL.createObjectURL(await host.readFile(await fileLink(host, a)));
  return <VoicePlayer load={load} loudness={bars} millis={a.millis ?? 0} disabled={!a.arrived && !upload} />;
}

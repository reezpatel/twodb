import { Dialog, DialogContent, DialogDescription, DialogTitle, FileCard, fileSize, IconButton, PdfView, PictureView, Stack } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import type { AttachmentRow } from "../api/engage.ts";
import { useHost } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";

const isPicture = (f: AttachmentRow) => /^image\/(png|jpe?g|gif|webp)$/i.test(f.kind);
const isPdf = (f: AttachmentRow) => f.kind.toLowerCase() === "application/pdf" || (f.kind === "application/octet-stream" && /\.pdf$/i.test(f.name));

/** The files of a mail. Pictures and PDF open here, the others are saved. */
export function Files({ files }: { files: AttachmentRow[] }) {
  const host = useHost();
  const [open, setOpen] = useState<AttachmentRow>();
  const save = useQuickAction(async (f: AttachmentRow) => host.openFile(await host.call("engage.attachment.open", { message: f.message_id, id: f.id, image: null })), []);
  if (!files.length) return null;
  return (
    <Stack direction="row" gap="sm" wrap>
      {files.map((f) => (
        <FileCard
          key={f.id}
          name={f.name}
          kind={f.kind}
          size={f.size}
          onOpen={() => (isPicture(f) || isPdf(f) ? setOpen(f) : save.run(f))}
          actions={
            <IconButton label={`Save ${f.name}`} onClick={() => save.run(f)}>
              <Download />
            </IconButton>
          }
        />
      ))}
      {open ? <Preview of={open} onSave={() => save.run(open)} onClose={() => setOpen(undefined)} /> : null}
    </Stack>
  );
}

function Preview({ of: f, onSave, onClose }: { of: AttachmentRow; onSave: () => void; onClose: () => void }) {
  const host = useHost();
  const file = useQuery({
    queryKey: ["file", f.id],
    queryFn: async () => host.readFile(await host.call("engage.attachment.open", { message: f.message_id, id: f.id, image: isPicture(f) ? "large" : null })),
    staleTime: Infinity,
    gcTime: 60_000,
  });
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent size="app">
        <Stack grow fill>
          <Stack direction="row" align="center" gap="sm" inset="bar" divider="bottom">
            <Stack grow>
              <DialogTitle>{f.name}</DialogTitle>
              <DialogDescription>{fileSize(f.size)}</DialogDescription>
            </Stack>
            <IconButton label="Save the file" size="lg" onClick={onSave}>
              <Download />
            </IconButton>
            <Stack padding="md" />
          </Stack>
          <Loaded of={file}>{(blob) => (isPicture(f) ? <PictureView file={blob} name={f.name} /> : <PdfView file={blob} name={f.name} />)}</Loaded>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

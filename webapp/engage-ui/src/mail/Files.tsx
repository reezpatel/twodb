import { canShow, FilePreview, isPicture } from "@twodb/app-kit";
import { FileCard, IconButton, Stack } from "@twodb/blocks";
import { Download } from "lucide-react";
import { useState } from "react";
import type { AttachmentRow } from "../api/engage.ts";
import { useHost, useQuickAction } from "../parts/data.ts";

/** The files of a mail. Pictures and PDF open here, the others are saved. */
export function Files({ files }: { files: AttachmentRow[] }) {
  const host = useHost();
  const [open, setOpen] = useState<AttachmentRow>();
  const save = useQuickAction(async (f: AttachmentRow) => host.openFile(await host.call("engage.attachment.open", { message: f.message_id, id: f.id, image: null })), []);
  if (!files.length) return null;
  const read = async (f: AttachmentRow) => host.readFile(await host.call("engage.attachment.open", { message: f.message_id, id: f.id, image: isPicture(f) ? "large" : null }));
  return (
    <Stack direction="row" gap="sm" wrap>
      {files.map((f) => (
        <FileCard
          key={f.id}
          name={f.name}
          kind={f.kind}
          size={f.size}
          onOpen={() => (canShow(f) ? setOpen(f) : save.run(f))}
          actions={
            <IconButton label={`Save ${f.name}`} onClick={() => save.run(f)}>
              <Download />
            </IconButton>
          }
        />
      ))}
      {open ? <FilePreview of={open} read={() => read(open)} onSave={() => save.run(open)} onClose={() => setOpen(undefined)} /> : null}
    </Stack>
  );
}

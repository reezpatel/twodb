import { canShow, FilePreview, isPicture } from "@twodb/app-kit";
import { Attachments, Drawer, FilePicker, IconButton, Stack, Text, useLargeViewport, fileSize, type AttachmentItem } from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { FilePlus2 } from "lucide-react";
import { useState } from "react";
import type { BoardSetup, TicketDetails, TicketFileRow } from "../api/tacktick.ts";
import { useTacktick } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";
import { Links, Relations } from "./Parts.tsx";
import { Properties } from "./Properties.tsx";
import { again, stop, TABLE, upload, useUploads } from "./uploads.ts";

interface Props { of: TicketDetails; setup: BoardSetup; fixed: boolean; open: boolean; onOpenChange: (open: boolean) => void }
const attachmentKind = (kind: string): AttachmentItem["kind"] => kind === "application/pdf" ? "pdf" : kind.startsWith("image/") ? "image" : "file";

/** Ticket planning, relations and attachments, beside the page rather than in its reading column. */
export function TicketSidebar({ of: d, setup, fixed, open, onOpenChange }: Props) {
  const { host, me } = useTacktick();
  const large = useLargeViewport();
  const client = useQueryClient();
  const sending = useUploads(d.info.ticket.id);
  const [preview, setPreview] = useState<TicketFileRow>();
  const link = (f: TicketFileRow, image: "large" | null = null) => host.call("kernel.file.download_link", { table: TABLE, key: [f.ticket_id, f.id], file: f.file!, name: f.name, image });
  const save = useQuickAction(async (f: TicketFileRow) => host.openFile(await link(f)), []);
  const remove = useQuickAction((file: TicketFileRow) => host.call("tacktick.ticket.attach", { file, remove: true }), ["ticket", "tickets"], "The file is removed.");
  const files = d.files.filter((f) => !sending.some((u) => u.row.id === f.id));
  const items: AttachmentItem[] = [
    ...files.map((f) => ({ id: f.id, name: f.name, kind: attachmentKind(f.kind), size: fileSize(f.size) })),
    ...sending.map((u) => ({ id: u.row.id, name: u.row.name, kind: attachmentKind(u.row.kind), size: fileSize(u.row.size), status: u.error ? "error" as const : "uploading" as const, progress: Math.round(u.progress * 100) })),
  ];
  const openFile = (id: string) => { const f = files.find((f) => f.id === id); if (f) canShow(f) ? setPreview(f) : save.run(f); };
  return <>
    <Drawer
      mode={large ? "push" : "overlay"}
      open={open}
      onOpenChange={onOpenChange}
      title="Ticket details"
      variant="flush"
      side="right"
      size={400}
      minSize={320}
      maxSize={480}
      resizable={large}
      mobileSheet={false}
      contained
    >
      <Stack grow fill scroll="y" padding="lg" gap="lg">
        <Properties of={d} setup={setup} fixed={fixed} />
        <Relations of={d} setup={setup} fixed={fixed} />
        <Stack gap="md">
          <Stack direction="row" align="center" justify="between">
            <Text as="h3" type="body-bold">Files & links</Text>
            {fixed ? null : <FilePicker onFiles={(all) => void upload(host, client, d.info.ticket.id, me.user, all)}>{(choose) => <IconButton label="Attach a file" size="sm" onClick={choose}><FilePlus2 /></IconButton>}</FilePicker>}
          </Stack>
          {items.length ? <Attachments
            items={items}
            columns="single"
            onOpen={openFile}
            onDownload={(id) => { const f = files.find((f) => f.id === id); if (f) save.run(f); }}
            onRemove={fixed ? undefined : (id) => { const f = files.find((f) => f.id === id); const u = sending.find((u) => u.row.id === id); if (f) remove.run(f); else if (u) void stop(host, client, u); }}
            onRetry={(id) => { const u = sending.find((u) => u.row.id === id); if (u) void again(host, client, u); }}
          /> : null}
          <Links of={d} setup={setup} fixed={fixed} />
        </Stack>
      </Stack>
    </Drawer>
    {preview ? <FilePreview of={preview} read={async () => host.readFile(await link(preview, isPicture(preview) ? "large" : null))} onSave={() => save.run(preview)} onClose={() => setPreview(undefined)} /> : null}
  </>;
}


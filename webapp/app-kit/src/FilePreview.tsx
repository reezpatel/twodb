import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogTitle, fileSize, IconButton, PdfView, PictureView, Stack } from "@twodb/blocks";
import { Download } from "lucide-react";
import { Loaded } from "./Loaded.tsx";

interface File {
  id: string;
  name: string;
  kind: string;
  size?: number;
}
export const isPicture = (f: Pick<File, "kind">) => /^image\/(png|jpe?g|gif|webp)$/i.test(f.kind);
const isPdf = (f: File) => f.kind.toLowerCase() === "application/pdf" || (f.kind === "application/octet-stream" && /\.pdf$/i.test(f.name));
/** Whether `FilePreview` can show it. Others are only saved. */
export const canShow = (f: File) => isPicture(f) || isPdf(f);

/** A picture or a PDF over the whole page. */
export function FilePreview({ of: f, read, onSave, onClose }: { of: File; read: () => Promise<Blob>; onSave: () => void; onClose: () => void }) {
  const file = useQuery({ queryKey: ["file", f.id], queryFn: read, staleTime: Infinity, gcTime: 60_000 });
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent size="app">
        <Stack grow fill>
          <Stack direction="row" align="center" gap="sm" inset="bar" divider="bottom">
            <Stack grow>
              <DialogTitle>{f.name}</DialogTitle>
              <DialogDescription>{f.size === undefined ? "File" : fileSize(f.size)}</DialogDescription>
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

import { ArrowUp, Download, Folder, File as FileIcon, FileArchive, FileAudio, FileCode2, FileImage, FileVideo, Trash2 } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@twodb/blocks";
import type { StorageEntry, StorageListing } from "../../../lib/api";
import { formatBytes, formatDateTime } from "../../../lib/format";
import { FeatureConfirm } from "../../../components/FeatureConfirm";

export interface StorageTableProps {
  listing: StorageListing;
  prefix: string;
  canWrite: boolean;
  confirmingKey: string | null;
  busyKey: string | null;
  onOpenFolder: (name: string) => void;
  onUp: () => void;
  onDownload: (entry: StorageEntry) => void;
  onStartRemove: (entry: StorageEntry) => void;
  onCancelRemove: () => void;
  onConfirmRemove: (entry: StorageEntry) => void;
}

const KIND_ICONS = {
  image: FileImage,
  video: FileVideo,
  audio: FileAudio,
  archive: FileArchive,
  text: FileCode2,
  file: FileIcon,
} as const;
type Kind = keyof typeof KIND_ICONS;

const kindOf = (name: string): Kind => {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico"].includes(ext)) return "image";
  if (["mp4", "mov", "webm", "mkv", "avi"].includes(ext)) return "video";
  if (["mp3", "wav", "ogg", "m4a", "flac", "aac"].includes(ext)) return "audio";
  if (["zip", "gz", "tar", "7z", "rar", "bz2", "xz"].includes(ext)) return "archive";
  if (["json", "txt", "md", "csv", "log", "yml", "yaml", "xml", "html", "js", "ts", "css", "pdf"].includes(ext)) return "text";
  return "file";
};

const entryClass =
  "flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-[4px] px-1 py-0.5 text-left text-[12px] font-medium text-ink outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep";
const iconButtonClass = (danger: boolean) =>
  `cursor-pointer rounded-[4px] p-1 outline-none transition-colors focus-visible:outline-2 ${
    danger ? "text-ink-muted hover:bg-destructive/10 hover:text-destructive focus-visible:outline-destructive" : "text-ink-muted hover:bg-stone hover:text-ink focus-visible:outline-ion-deep"
  } disabled:pointer-events-none disabled:opacity-45`;

/** Dumb/presentational — folder rows (with ".." when nested) then object rows, on a blocks Table. */
export function StorageTable(props: StorageTableProps) {
  const { listing, prefix, canWrite } = props;
  const empty = listing.folders.length === 0 && listing.objects.length === 0;

  return (
    <Table className="min-w-[720px]">
      <TableHeader>
        <TableRow>
          <TableHead className="h-9 px-3 text-[10px] tracking-[0.09em] uppercase">Name</TableHead>
          <TableHead className="h-9 w-28 px-3 text-[10px] tracking-[0.09em] uppercase">Size</TableHead>
          <TableHead className="h-9 w-48 px-3 text-[10px] tracking-[0.09em] uppercase">Modified</TableHead>
          <TableHead className="h-9 w-24 px-3 text-right text-[10px] tracking-[0.09em] uppercase">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {prefix ? (
          <TableRow className="text-[12px]">
            <TableCell className="h-9 px-3">
              <button type="button" onClick={props.onUp} aria-label="Parent folder" className={entryClass}>
                <ArrowUp size={15} strokeWidth={1.6} aria-hidden className="shrink-0 text-muted-foreground" />
                <span className="text-muted-foreground">..</span>
              </button>
            </TableCell>
            <TableCell className="h-9 px-3 text-muted-foreground">—</TableCell>
            <TableCell className="h-9 px-3 text-muted-foreground">—</TableCell>
            <TableCell className="h-9 px-3" />
          </TableRow>
        ) : null}
        {listing.folders.map((folder) => (
          <TableRow key={`f:${folder}`} className="text-[12px]">
            <TableCell className="h-9 px-3">
              <button type="button" onClick={() => props.onOpenFolder(folder)} className={`${entryClass} max-w-[480px]`}>
                <Folder size={15} strokeWidth={1.6} aria-hidden className="shrink-0 text-muted-foreground" />
                <span className="truncate">{folder}</span>
              </button>
            </TableCell>
            <TableCell className="h-9 px-3 text-muted-foreground">—</TableCell>
            <TableCell className="h-9 px-3 text-muted-foreground">—</TableCell>
            <TableCell className="h-9 px-3" />
          </TableRow>
        ))}
        {listing.objects.map((entry) => {
          const confirming = props.confirmingKey === entry.key;
          const busy = props.busyKey === entry.key;
          const Icon = KIND_ICONS[kindOf(entry.name)];
          return (
            <TableRow key={`o:${entry.key}`} aria-busy={busy || undefined} className="group text-[12px]">
              <TableCell className="h-9 px-3">
                <span className={`${entryClass} max-w-[480px] cursor-default hover:bg-transparent`}>
                  <Icon size={15} strokeWidth={1.5} aria-hidden className="shrink-0 text-ink-muted" />
                  <span className="truncate" title={entry.key}>
                    {entry.name}
                  </span>
                </span>
              </TableCell>
              <TableCell className="h-9 px-3 font-mono text-[11px] text-ink-muted">{formatBytes(entry.size)}</TableCell>
              <TableCell className="h-9 px-3 text-muted-foreground">{formatDateTime(entry.lastModified)}</TableCell>
              <TableCell className="h-9 px-3 text-right">
                {confirming ? (
                  <FeatureConfirm
                    prompt={
                      <>
                        Delete <strong>{entry.name}</strong>?
                      </>
                    }
                    busy={busy}
                    onConfirm={() => props.onConfirmRemove(entry)}
                    onCancel={props.onCancelRemove}
                  />
                ) : (
                  <span className="flex justify-end gap-0.5">
                    <button type="button" onClick={() => props.onDownload(entry)} aria-label={`Download ${entry.name}`} title="Download" className={iconButtonClass(false)}>
                      <Download size={15} strokeWidth={1.6} />
                    </button>
                    {canWrite ? (
                      <button
                        type="button"
                        onClick={() => props.onStartRemove(entry)}
                        aria-label={`Delete ${entry.name}`}
                        title="Delete"
                        disabled={busy}
                        className={iconButtonClass(true)}
                      >
                        <Trash2 size={15} strokeWidth={1.6} />
                      </button>
                    ) : null}
                  </span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
        {empty ? (
          <TableRow className="text-[12px]">
            <TableCell className="h-20 px-3 text-center text-muted-foreground" colSpan={4}>
              Empty folder{canWrite ? " — upload a file, or open a folder on the left." : "."}
            </TableCell>
          </TableRow>
        ) : null}
      </TableBody>
    </Table>
  );
}


import * as React from "react";
import { File, FileText, Image as ImageIcon } from "lucide-react";

export const fileSize = (bytes: number) =>
  bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : bytes < 1_000_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${(bytes / 1_000_000_000).toFixed(1)} GB`;

export interface FileCardProps {
  name: string;
  /** E.g. `image/png`. */
  kind: string;
  /** Missing if it is not known. */
  size?: number;
  /** From 0 to 1 while it is sent. */
  progress?: number;
  error?: string;
  /** A small picture of it, instead of the sign. */
  picture?: string;
  onOpen?: () => void;
  actions?: React.ReactNode;
}

/** A file with its name and size. */
export function FileCard({ name, kind, size, progress, error, picture, onOpen, actions }: FileCardProps) {
  const Icon = kind.startsWith("image/") ? ImageIcon : kind === "application/pdf" || kind.startsWith("text/") ? FileText : File;
  const inner = (
    <>
      {picture ? <img src={picture} alt="" className="-my-0.5 -ml-1 size-9 shrink-0 rounded-[3px] object-cover" /> : <Icon aria-hidden className="size-4 shrink-0 text-ink-muted" />}
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[13px] leading-4 text-ink">{name || "Without a name"}</span>
        <span className={error ? "block truncate text-xs text-destructive" : "block text-xs text-ink-muted"}>
          {error ?? (progress !== undefined && progress < 1 ? `${Math.round(progress * 100)}%${size === undefined ? "" : ` of ${fileSize(size)}`}` : size === undefined ? "" : fileSize(size))}
        </span>
      </span>
    </>
  );
  return (
    <div data-slot="file-card" className="relative flex w-60 max-w-full items-center gap-1 overflow-hidden rounded-sm border border-outline bg-paper pr-1 font-sans">
      {onOpen ? (
        <button type="button" aria-label={`Open ${name}`} onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 outline-none hover:bg-stone focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]">
          <span className="contents truncate">{inner}</span>
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5">{inner}</div>
      )}
      {actions}
      {progress !== undefined && progress < 1 && !error ? (
        <div role="progressbar" aria-label={`Sending ${name}`} aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} className="absolute inset-x-0 bottom-0 h-0.5 bg-ink/10">
          <div className="h-full bg-ion-deep transition-[width]" style={{ width: `${progress * 100}%` }} />
        </div>
      ) : null}
    </div>
  );
}

export interface FilePickerProps {
  onFiles: (files: File[]) => void;
  /** Takes a picture with the camera of the phone. Elsewhere pictures are chosen. */
  camera?: boolean;
  /** Which kinds are offered, such as `image/png,image/jpeg`. */
  accept?: string;
  /** The button that opens it. */
  children: (open: () => void) => React.ReactNode;
}
/** Lets the user choose files. */
export function FilePicker({ onFiles, camera = false, accept, children }: FilePickerProps) {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple={!camera}
        accept={camera ? "image/*" : accept}
        capture={camera ? "environment" : undefined}
        hidden
        aria-label={camera ? "Picture" : "Files"}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = ""; // so the same file can be chosen again
          if (files.length) onFiles(files);
        }}
      />
      {children(() => input.current?.click())}
    </>
  );
}

/** Events that an inner zone has taken. */
const taken = new WeakSet<Event>();
/** Files can be dropped anywhere on it. With one inside of another, the inner one takes them. */
export function DropZone({ onFiles, label = "Drop files to attach them", children }: { onFiles: (files: File[]) => void; label?: string; children: React.ReactNode }) {
  const [over, setOver] = React.useState(false);
  const has = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  return (
    <div
      data-slot="drop-zone"
      // A frame would keep the files for itself.
      className={`relative flex min-h-0 flex-1 flex-col ${over ? "[&_iframe]:pointer-events-none" : ""}`}
      onDragOver={(e) => {
        if (!has(e)) return;
        e.preventDefault();
        if (taken.has(e.nativeEvent)) return setOver(false);
        taken.add(e.nativeEvent);
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!has(e)) return;
        setOver(false);
        e.preventDefault();
        if (taken.has(e.nativeEvent)) return;
        taken.add(e.nativeEvent);
        const files = [...e.dataTransfer.files];
        if (files.length) onFiles(files);
      }}
    >
      {children}
      {over ? <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-[10px] border-2 border-dashed border-ion-deep bg-paper/90 font-sans text-sm text-ink">{label}</div> : null}
    </div>
  );
}

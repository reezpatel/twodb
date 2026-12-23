import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { FileArchive, FileCode, FileSpreadsheet, FileText, File, Music, Presentation } from "lucide-react";
import { cn } from "../../../lib/utils";
import { formatFileSize } from "../../../lib/format";

/** A non-media attachment: shown as an icon by type with a file-type badge and the file name. */
export interface FileTileData {
  /** Lower-cased extension without the dot, e.g. "pdf" (from the name or the content type). */
  ext: string;
  /** File name as the sender gave it. */
  name: string;
  size?: number;
  /** Short-lived presigned GET; the tile opens/downloads it when present. */
  src?: string;
}

const tileVariants = cva("relative flex h-full w-full flex-col items-center justify-center gap-2 overflow-hidden bg-stone text-ink", {
  variants: {
    /** `sm` board card: static, tap goes to the pin. `lg` detail view: a link that opens the file. */
    size: {
      sm: "p-3 text-center",
      lg: "min-h-40 rounded-[10px] border border-dashed border-outline p-6 text-center hover:bg-stone/60",
    },
  },
  defaultVariants: { size: "sm" },
});

export interface FileTileProps extends VariantProps<typeof tileVariants> {
  file: FileTileData;
  className?: string;
}

/** Icon for a file by extension/content type — a sensible default for unknown types. */
export function fileIcon(ext: string, contentType?: string) {
  if (["zip", "tar", "gz", "tgz", "7z", "rar", "bz2", "xz", "zst"].includes(ext)) return FileArchive;
  if (["xls", "xlsx", "csv", "tsv", "ods", "numbers"].includes(ext)) return FileSpreadsheet;
  if (["ppt", "pptx", "key", "odp"].includes(ext) || contentType?.includes("presentation")) return Presentation;
  if (["js", "ts", "tsx", "jsx", "rs", "py", "go", "java", "kt", "c", "cpp", "h", "sh", "json", "yaml", "yml", "toml", "xml", "html", "css"].includes(ext) || contentType?.startsWith("text/") && !["txt", "md"].includes(ext)) return FileCode;
  if (["mp3", "wav", "flac", "m4a", "aac", "ogg", "opus"].includes(ext) || contentType?.startsWith("audio/")) return Music;
  if (["pdf", "doc", "docx", "txt", "md", "rtf", "odt", "pages", "epub"].includes(ext)) return FileText;
  return File;
}

/** "report.pdf" → "pdf"; falls back to the subtype of the content type ("application/x-pdf" → "x-pdf" → "pdf"). */
export function fileExt(name?: string | null, contentType?: string | null): string {
  const fromName = name?.split(".").pop()?.toLowerCase().trim();
  if (fromName && fromName !== name?.toLowerCase()) return fromName.slice(0, 6);
  const subtype = contentType?.split(";")[0]?.split("/")[1]?.toLowerCase().replace(/^(x-|vnd\.|octet-stream$)/, "").split(".").pop();
  return (subtype || "file").slice(0, 6);
}

/**
 * File attachment tile: type icon, a small extension badge, and the file name. `size="lg"` is a link
 * that opens/downloads the file (presigned URL); `size="sm"` is a static tile on a board card — the
 * card itself opens the pin, where the file can be opened.
 */
export const FileTile = React.forwardRef<HTMLAnchorElement | HTMLDivElement, FileTileProps>(function FileTile({ file, size, className }, ref) {
  const ext = file.ext || fileExt(file.name);
  const Icon = fileIcon(ext);
  const body = (
    <>
      <span className="relative flex shrink-0 items-center justify-center" aria-hidden>
        <Icon className={cn(size === "lg" ? "size-10" : "size-8")} strokeWidth={1.5} />
        <span className={cn("absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-[4px] bg-ink px-1 font-mono font-medium uppercase leading-[1.1] text-paper", size === "lg" ? "text-[10px]" : "text-[9px]")}>
          {ext}
        </span>
      </span>
      <span className={cn("line-clamp-2 w-full break-all text-ink", size === "lg" ? "text-sm font-medium" : "text-xs font-medium")}>{file.name}</span>
      {size === "lg" && file.size ? <span className="text-xs text-ink-muted">{formatFileSize(file.size)}</span> : null}
    </>
  );

  if (size === "lg" && file.src) {
    // `download` makes the browser save (or hand to the system viewer for types it cannot render)
    // instead of navigating the console away. The presigned URL carries the real content type.
    return (
      <a ref={ref as React.Ref<HTMLAnchorElement>} href={file.src} download={file.name} target="_blank" rel="noreferrer" className={cn(tileVariants({ size }), className)} data-slot="file-tile" data-size="lg">
        {body}
      </a>
    );
  }
  return (
    <div ref={ref as React.Ref<HTMLDivElement>} className={cn(tileVariants({ size }), className)} data-slot="file-tile" data-size={size ?? "sm"} title={file.name}>
      {body}
    </div>
  );
});


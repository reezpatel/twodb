import * as React from "react";
import { Download, Ellipsis, File, FileText, Image as ImageIcon, RotateCcw, Trash2 } from "lucide-react";
import { IconButton } from "../src/icon-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../compound/dropdown-menu";
import { cn } from "../src/utils";

export interface AttachmentItem {
  id: string;
  kind?: "document" | "file" | "image" | "pdf";
  name: string;
  /** Percentage from 0 to 100 while uploading. */
  progress?: number;
  size?: string;
  status?: "error" | "ready" | "uploading";
  /** Optional image thumbnail. It never replaces the accessible file name. */
  url?: string;
}

export interface AttachmentsProps extends Omit<React.ComponentProps<"ul">, "onChange"> {
  /** Applies a status to items that do not have an explicit one. */
  variant?: "default" | "uploading" | "failed";
  items: AttachmentItem[];
  /** A single column, such as in a narrow details drawer. */
  columns?: "auto" | "single";
  onRemove?: (id: string) => void;
  onRetry?: (id: string) => void;
  onOpen?: (id: string) => void;
  /** Downloads a ready attachment. Defaults to onOpen when omitted. */
  onDownload?: (id: string) => void;
}

/** A responsive file list with previews, upload progress, retry and removal. */
export function Attachments({ className, items, columns = "auto", onRemove, onRetry, onOpen, onDownload, variant = "default", ...props }: AttachmentsProps) {
  return <ul aria-label="Attachments" data-slot="attachments" className={cn("grid gap-3", columns === "auto" && "sm:grid-cols-2", className)} {...props}>
    {items.map((attachment) => {
      const item = { ...attachment, status: attachment.status ?? (variant === "failed" ? "error" : variant === "uploading" ? "uploading" : "ready") };
      return <li key={item.id} data-status={item.status} className="relative flex min-w-0 items-center gap-3 overflow-hidden rounded-lg border border-outline bg-elevation-2 p-3 shadow-sm">
        <AttachmentPreview item={item} />
        <div className="min-w-0 flex-1">
          {onOpen ? <button type="button" onClick={() => onOpen(item.id)} className="typ-body block max-w-full truncate text-left underline-offset-4 outline-none hover:underline focus-visible:underline">{item.name}</button> : <p className="typ-body truncate leading-5">{item.name}</p>}
          <p className={item.status === "error" ? "typ-danger mt-0.5" : "typ-caption mt-0.5"}>{item.status === "uploading" ? `${item.progress ?? 0}% uploaded` : item.status === "error" ? "Upload failed" : item.size}</p>
        </div>
        <DropdownMenu><DropdownMenuTrigger asChild><IconButton label={`Actions for ${item.name}`} size="sm"><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end" layer="top">
          {item.status === "ready" && (onDownload || onOpen) ? <DropdownMenuItem onClick={() => (onDownload ?? onOpen)?.(item.id)}><Download /> Download</DropdownMenuItem> : null}
          {item.status === "error" && onRetry ? <DropdownMenuItem onClick={() => onRetry(item.id)}><RotateCcw /> Retry upload</DropdownMenuItem> : null}
          {onRemove ? <DropdownMenuItem variant="destructive" onClick={() => onRemove(item.id)}><Trash2 /> Delete</DropdownMenuItem> : null}
        </DropdownMenuContent></DropdownMenu>
        {item.status === "uploading" ? <div role="progressbar" aria-label={`Uploading ${item.name}`} aria-valuenow={item.progress ?? 0} aria-valuemin={0} aria-valuemax={100} className="absolute inset-x-0 bottom-0 h-0.5 bg-ink/10"><div className="h-full bg-ink transition-[width] duration-300" style={{ width: `${Math.max(0, Math.min(100, item.progress ?? 0))}%` }} /></div> : null}
      </li>;
    })}
  </ul>;
}

function AttachmentPreview({ item }: { item: AttachmentItem }) {
  if (item.kind === "image" && item.url) return <img alt="" className="size-10 shrink-0 rounded-md object-cover" height={40} src={item.url} width={40} />;
  const kind = item.kind === "pdf" || /\.pdf$/i.test(item.name) ? "pdf" : (item.kind ?? "file");
  const Icon = kind === "image" ? ImageIcon : kind === "document" || kind === "pdf" ? FileText : File;
  const colors = { image: "bg-info/10 typ-info", document: "bg-info/10 typ-info", pdf: "bg-destructive/10 typ-danger", file: "bg-warning/10 typ-warning" } as const;
  return <span aria-hidden="true" className={cn("flex size-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-md", colors[kind])}>
    <Icon width={16} height={16} strokeWidth={1.5} />
    {kind === "pdf" ? <span className="typ-micro">PDF</span> : null}
  </span>;
}

import * as React from "react";
import { Download, File, FileArchive, FileCode, FileImage, FileMusic, FileSpreadsheet, FileText, FileVideo, Folder, LoaderCircle, MoreHorizontal, Presentation, Trash2 } from "lucide-react";
import { Badge } from "../src/badge";
import { Button } from "../src/button";
import { Card, CardContent } from "../src/card";
import { EmptyState } from "../src/empty-state";
import { IconButton } from "../src/icon-button";
import { Skeleton } from "../src/primitives";
import { cn } from "../src/utils";
import { formatStorageSize, storageFileKind, storageKindForFile, storageShare, storageStatus, type StorageFileKind } from "../src/storage";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./dropdown-menu";

export interface StorageFile { id: string; name: string; href: string; location: string; size: number; kind?: StorageFileKind }
export interface StorageKind { kind: StorageFileKind; size: number; label?: string }
export interface StorageOverviewProps extends Omit<React.ComponentProps<"section">, "title"> {
  title?: string;
  plan?: string;
  limit: number;
  /** `quota` warns against a finite plan; `unlimited` reports usage without a capacity or limit warning. */
  mode?: "quota" | "unlimited";
  breakdown?: StorageKind[];
  largestFiles?: StorageFile[];
  status?: "loading" | "error";
  errorMessage?: string;
  onRetry?: () => void;
  onDownload?: (file: StorageFile) => void;
  /** A successful promise removes the file and updates the breakdown locally. */
  onDelete?: (file: StorageFile) => Promise<void>;
  upgradeHref?: string;
  onUpgrade?: () => void;
  upgradeLabel?: string;
  upgradeHint?: React.ReactNode;
}

const icons: Record<StorageFileKind, React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = { archive: FileArchive, audio: FileMusic, code: FileCode, document: FileText, folder: Folder, image: FileImage, other: File, pdf: FileText, presentation: Presentation, spreadsheet: FileSpreadsheet, video: FileVideo };
const labels: Record<StorageFileKind, string> = { archive: "Archive", audio: "Audio", code: "Code", document: "Document", folder: "Folder", image: "Image", other: "Other", pdf: "PDF", presentation: "Presentation", spreadsheet: "Spreadsheet", video: "Video" };
const colors = ["var(--info)", "var(--success)", "var(--warning)", "var(--ion)", "var(--ink-muted)"];
const emptyKinds: StorageKind[] = [];
const emptyFiles: StorageFile[] = [];

/** Storage usage, category breakdown, and caller-owned actions on the largest files. */
export function StorageOverview({ title = "Storage", plan = "Team plan", limit, mode = "quota", breakdown: supplied = emptyKinds, largestFiles = emptyFiles, status, errorMessage = "Storage details could not be loaded. Try again.", onRetry, onDownload, onDelete, upgradeHref, onUpgrade, upgradeLabel = "Upgrade storage", upgradeHint, className, ...props }: StorageOverviewProps) {
  const [deleted, setDeleted] = React.useState<ReadonlySet<string>>(() => new Set());
  const [deleting, setDeleting] = React.useState<ReadonlySet<string>>(() => new Set());
  const [message, setMessage] = React.useState("");
  const id = React.useId();
  const pending = React.useRef(new Set<string>());
  const mounted = React.useRef(true);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const files = React.useMemo(() => largestFiles.filter((file) => !deleted.has(file.id)), [deleted, largestFiles]);
  const breakdown = React.useMemo(() => {
    const kinds = supplied.map((item) => item.kind);
    const freed = new Map<StorageFileKind, number>();
    for (const file of largestFiles) if (deleted.has(file.id)) { const kind = storageKindForFile(file.kind ?? storageFileKind(file.name), kinds); freed.set(kind, (freed.get(kind) ?? 0) + file.size); }
    return supplied.map((item) => ({ ...item, size: Math.max(0, item.size - (freed.get(item.kind) ?? 0)) }));
  }, [deleted, largestFiles, supplied]);
  const used = breakdown.reduce((sum, item) => sum + item.size, 0);
  const free = Math.max(0, limit - used);
  const denominator = mode === "unlimited" ? used : limit;
  const usage = storageStatus(used, limit);
  const largest = breakdown.reduce<StorageKind | undefined>((top, item) => top && top.size >= item.size ? top : item, undefined);
  const reclaimable = files.reduce((sum, file) => sum + file.size, 0);
  const remove = async (file: StorageFile) => {
    if (!onDelete || pending.current.has(file.id)) return;
    pending.current.add(file.id);
    setDeleting((current) => new Set([...current, file.id]));
    setMessage(`Deleting ${file.name}…`);
    try {
      await onDelete(file);
      setDeleted((current) => new Set([...current, file.id]));
      setMessage(`Deleted ${file.name}, freeing ${formatStorageSize(file.size)}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `Could not delete ${file.name}. Try again.`);
    } finally {
      pending.current.delete(file.id);
      if (mounted.current) setDeleting((current) => { const next = new Set(current); next.delete(file.id); return next; });
    }
  };
  const upgrade = upgradeLabel && (upgradeHref || onUpgrade) ? onUpgrade ? <Button size="sm" onClick={onUpgrade}>{upgradeLabel}</Button> : <Button size="sm" asChild><a href={upgradeHref}>{upgradeLabel}</a></Button> : null;
  return <Card className={cn("w-full", className)}><CardContent className="p-4 sm:p-5"><section data-slot="storage-overview" aria-labelledby={id} className="@container flex flex-col gap-4" {...props}>
    <header className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 id={id} className="typ-heading-5">{title}</h3>{status === "loading" ? <Skeleton className="mt-2 h-4 w-64 max-w-full" /> : <p className="typ-body-muted">{largest?.size ? mode === "unlimited" ? `${largest.label ?? labels[largest.kind]} uses the most space in this ${plan}.` : `${largest.label ?? labels[largest.kind]} uses the most space, and ${formatStorageSize(free)} of the ${plan} is free.` : `Nothing stored on the ${plan} yet.`}</p>}</div>{status === "loading" ? <Badge size="sm"><LoaderCircle className="animate-spin motion-reduce:animate-none" />Loading</Badge> : mode === "unlimited" ? <Badge size="sm" tone="success">Unlimited</Badge> : <Badge size="sm" tone={usage === "ok" ? "success" : usage === "warning" ? "warning" : "danger"}>{usage === "ok" ? "Within limit" : usage === "warning" ? "Nearing limit" : usage === "critical" ? "Critical" : "Over limit"}</Badge>}</header>
    {status === "loading" ? <Loading /> : status === "error" ? <EmptyState title="Couldn’t load storage" description={errorMessage} action={onRetry ? <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button> : undefined} /> : !breakdown.length ? <EmptyState icon={<Folder />} title="Nothing stored yet" description={`Files on the ${plan} will appear here with their usage by kind.`} action={upgrade} /> : <>
      <div className="flex flex-col gap-3 border-t border-outline pt-4"><div className="flex flex-wrap items-baseline gap-x-2"><span className="typ-heading-2 tabular-nums">{formatStorageSize(used)}</span><span className="typ-body-muted">{mode === "unlimited" ? "current usage" : `of ${formatStorageSize(limit)}`}</span>{mode === "unlimited" ? null : <span className="typ-caption ml-auto">{Math.round(storageShare(used, limit))}% used</span>}</div>
        <div role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={denominator} aria-valuenow={used} aria-valuetext={mode === "unlimited" ? `${formatStorageSize(used)} current usage` : `${formatStorageSize(used)} of ${formatStorageSize(limit)}`} className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-elevation-3">{breakdown.filter((item) => item.size > 0).map((item, index) => <span key={item.kind} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${Math.max(0, item.size) / Math.max(limit, used) * 100}%`, backgroundColor: item.kind === "other" ? "var(--ink-muted)" : colors[index % colors.length] }} />)}</div>
        <ul className="grid gap-x-6 @sm:grid-cols-2">{breakdown.map((item, index) => <li key={item.kind} className="flex min-w-0 items-center gap-2 border-b border-outline py-2"><span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: item.kind === "other" ? "var(--ink-muted)" : colors[index % colors.length] }} /><span className="typ-body-muted truncate">{item.label ?? labels[item.kind]}</span><span className="typ-body-bold ml-auto tabular-nums">{formatStorageSize(item.size)}</span><span className="typ-caption w-9 text-right tabular-nums">{Math.round(storageShare(item.size, denominator))}%</span></li>)}</ul>
      </div>
      <section aria-labelledby={`${id}-files`} className="flex flex-col gap-1"><div><h4 id={`${id}-files`} className="typ-body-bold">Largest files</h4>{files.length ? <p className="typ-body-muted">Deleting these {files.length === 1 ? "file" : `${files.length} files`} would free {formatStorageSize(reclaimable)}.</p> : null}</div>
        {files.length ? <ul className="mt-1 flex flex-col border-t border-outline">{files.map((file) => <li key={file.id} data-file={file.id} data-deleting={deleting.has(file.id) || undefined} className="flex items-center gap-2 border-b border-outline py-2.5"><FileKindIcon kind={file.kind ?? storageFileKind(file.name)} /><div className="flex min-w-0 flex-1 flex-col"><a href={file.href} className="typ-body-bold truncate rounded-sm underline-offset-4 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep">{file.name}</a><span className="typ-caption truncate">{file.location}</span></div><span className="typ-body shrink-0 tabular-nums">{formatStorageSize(file.size)}</span>{onDownload || onDelete ? <DropdownMenu modal={false}><DropdownMenuTrigger asChild><IconButton label={`Actions for ${file.name}`} size="sm" variant="ghost" disabled={deleting.has(file.id)}>{deleting.has(file.id) ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <MoreHorizontal />}</IconButton></DropdownMenuTrigger><DropdownMenuContent align="end">{onDownload ? <DropdownMenuItem onSelect={() => onDownload(file)}><Download />Download</DropdownMenuItem> : null}{onDelete ? <>{onDownload ? <DropdownMenuSeparator /> : null}<DropdownMenuItem variant="destructive" onSelect={() => void remove(file)}><Trash2 />Delete</DropdownMenuItem></> : null}</DropdownMenuContent></DropdownMenu> : null}</li>)}</ul> : <p className="typ-body-muted border-t border-outline py-3">No large files left to review.</p>}
      </section>
      <footer className="flex flex-wrap items-center justify-between gap-3"><p aria-live="polite" className="typ-body-muted min-w-0 flex-1">{message || upgradeHint || (mode === "unlimited" ? `No storage limit on the ${plan}.` : `${formatStorageSize(free)} available on the ${plan}.`)}</p>{upgrade}</footer>
    </>}
  </section></CardContent></Card>;
}

export function FileKindIcon({ kind = "other", className }: { kind?: StorageFileKind; className?: string }) {
  const Icon = icons[kind];
  return <span aria-hidden data-slot="file-kind-icon" className={cn("typ-caption grid size-8 shrink-0 place-items-center rounded-md bg-elevation-3", className)}><Icon className="size-4" aria-hidden /></span>;
}
function Loading() {
  return <div aria-label="Loading storage details"><span className="sr-only">Loading storage details</span><div aria-hidden><Skeleton className="h-10 w-32" /><Skeleton className="mt-4 h-2.5 w-full" /><div className="mt-4 grid gap-2 sm:grid-cols-2">{Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-8 w-full" />)}</div><Skeleton className="mt-5 h-4 w-28" />{Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="mt-2 h-10 w-full" />)}</div></div>;
}

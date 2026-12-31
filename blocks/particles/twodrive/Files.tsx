import { Archive, ArrowDown, ArrowUp, ArrowUpDown, AudioLines, Check, Copy, Download, Ellipsis, Eye, File, FileArchive, FileCode2, FileImage, FileText, Folder, FolderOpen, Link2, Move, Pencil, RotateCcw, Share2, Star, Trash2, UserPlus, Video } from "lucide-react";
import { type ReactNode } from "react";
import { Badge, Button, Card, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, FloatingToolbar, IconButton, Skeleton, Text } from "../../src";
import { bytes, date, nodeType, type Node, type ScreenProps, type SortDirection, type SortKey } from "./types";

export function NodeIcon({ node, large = false }: { node: Node; large?: boolean }) {
  const Icon = node.kind === "folder" ? Folder : node.mime.startsWith("image/") ? FileImage : node.mime.startsWith("video/") ? Video : node.mime.startsWith("audio/") ? AudioLines : node.mime.includes("zip") ? FileArchive : /json|javascript|typescript|xml|sql/.test(node.mime) ? FileCode2 : node.mime.startsWith("text/") || node.mime === "application/pdf" ? FileText : File;
  return <Icon aria-hidden className={large ? "size-12" : "size-5"} strokeWidth={large ? 1.25 : 1.7} />;
}

export function PageHeading({ eyebrow, title, description, actions, titleType = "heading-2" }: { eyebrow?: string; title: string; description: string; actions?: ReactNode; titleType?: "heading-2" | "heading-5" }) {
  return <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start"><div className="min-w-0">{eyebrow ? <Text type="label">{eyebrow}</Text> : null}<Text as="h1" type={titleType} className={eyebrow ? "mt-2" : undefined}>{title}</Text>{description ? <Text type="body-muted" className="mt-2 max-w-2xl">{description}</Text> : null}</div>{actions ? <div className="flex flex-none flex-wrap items-center gap-2">{actions}</div> : null}</div>;
}

export function LoadingFiles() {
  return <div role="status" aria-label="Loading files" className="grid gap-2"><span className="typ-body sr-only">Loading files</span>{[1, 2, 3, 4, 5].map((n) => <div className="flex items-center gap-4 rounded-md border border-outline bg-card p-4" key={n}><Skeleton className="size-5" /><Skeleton className="h-4 flex-1" /><Skeleton className="h-4 w-24" /><Skeleton className="hidden h-4 w-32 sm:block" /></div>)}</div>;
}

export function FileMenu({ node, props, trash = false }: { node: Node; props: ScreenProps; trash?: boolean }) {
  const { go, change, update, toast } = props;
  const item = (dialog: string) => change({ dialog, item: node.id });
  return <DropdownMenu><DropdownMenuTrigger asChild><IconButton size="sm" variant="ghost" label={`Actions for ${node.name}`} onClick={(event) => event.stopPropagation()}><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end">
    {trash ? <><DropdownMenuItem onSelect={() => item("restore")}><RotateCcw />Restore</DropdownMenuItem><DropdownMenuItem variant="destructive" onSelect={() => item("delete-permanent")}><Trash2 />Delete permanently</DropdownMenuItem></> : <>
      <DropdownMenuItem onSelect={() => node.kind === "folder" ? go(`/twodrive/d/${node.drive}/f/${node.id}`) : item("preview")}><FolderOpen />Open</DropdownMenuItem>
      {node.kind === "file" ? <DropdownMenuItem onSelect={() => item("preview")}><Eye />Preview</DropdownMenuItem> : null}
      <DropdownMenuItem onSelect={() => toast(`Download started for ${node.name}. This is a mock action.`)}><Download />Download</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => item("archive")}><Archive />Download as ZIP</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => { update((current) => ({ ...current, nodes: current.nodes.map((n) => n.id === node.id ? { ...n, starred: !n.starred } : n) })); toast(node.starred ? "Removed from Starred." : "Added to Starred."); }}><Star />{node.starred ? "Remove star" : "Add to Starred"}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => item("share")}><Share2 />Share</DropdownMenuItem>
      <DropdownMenuItem disabled={node.access === "view"} onSelect={() => item("rename")}><Pencil />Rename</DropdownMenuItem>
      <DropdownMenuItem disabled={node.access === "view"} onSelect={() => item("move")}><Move />Move to</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => item("copy")}><Copy />Copy to</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" disabled={node.access === "view"} onSelect={() => item("delete")}><Trash2 />{node.drive === "media" ? "Delete permanently" : "Move to trash"}</DropdownMenuItem>
    </>}
  </DropdownMenuContent></DropdownMenu>;
}

interface BrowserProps extends ScreenProps {
  items: Node[];
  trash?: boolean;
  compact?: boolean;
  selected: Set<string>;
  select(id: string): void;
  clear(): void;
}

export function FileBrowser(props: BrowserProps) {
  const { items, trash = false, compact = false, selected, select, clear } = props;
  const view = props.query.get("view") === "grid" ? "grid" : "list";
  const sort = (props.query.get("sort") ?? "name") as SortKey;
  const direction = (props.query.get("dir") ?? "asc") as SortDirection;
  const sorted = [...items].sort((a, b) => {
    const value = sort === "size" ? a.size - b.size : sort === "updated" ? a.modified - b.modified : sort === "kind" ? nodeType(a).localeCompare(nodeType(b)) : a.name.localeCompare(b.name);
    return (direction === "desc" ? -1 : 1) * (sort === "name" ? Number(b.kind === "folder") - Number(a.kind === "folder") || value : value);
  });
  const inspect = (node: Node) => { select(node.id); props.change({ details: node.id }); };
  const open = (node: Node) => {
    if (trash) return props.change({ dialog: "restore", item: node.id });
    if (node.kind === "folder") return props.go(`/twodrive/d/${node.drive}/f/${node.id}`);
    props.change({ dialog: "preview", item: node.id });
  };
  const keyboard = (event: React.KeyboardEvent<HTMLElement>, index: number) => {
    if (event.target !== event.currentTarget) return;
    let next: number | undefined;
    if (["ArrowDown", "ArrowRight"].includes(event.key)) next = Math.min(index + 1, sorted.length - 1);
    if (["ArrowUp", "ArrowLeft"].includes(event.key)) next = Math.max(0, index - 1);
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = sorted.length - 1;
    if (next !== undefined) { event.preventDefault(); const id = sorted[next]?.id; if (id) { document.querySelector<HTMLElement>(`[data-file="${CSS.escape(id)}"]`)?.focus(); if (event.shiftKey) select(id); } }
    if (event.key === "Enter") { event.preventDefault(); inspect(sorted[index]!); }
    if (event.key === " ") { event.preventDefault(); select(sorted[index]!.id); }
  };
  const setSort = (value: SortKey) => props.change({ sort: value, dir: sort === value ? direction === "asc" ? "desc" : "asc" : value === "updated" || value === "size" ? "desc" : "asc" });
  const chosen = sorted.filter((node) => selected.has(node.id));
  return <div className="relative min-w-0">
    {chosen.length ? <FloatingToolbar label={`${chosen.length} items selected`} summary={`${chosen.length} selected`} placement="viewport">
      <Button variant="ghost" size="sm" onClick={() => props.change({ dialog: "archive", item: chosen[0]?.id ?? null })}><Archive /><span className="typ-body hidden sm:inline">ZIP</span></Button>
      <Button variant="ghost" size="sm" onClick={() => props.change({ dialog: "move", item: chosen[0]?.id ?? null })}><Move /><span className="typ-body hidden sm:inline">Move</span></Button>
      <Button variant="ghost" size="sm" onClick={() => props.change({ dialog: "copy", item: chosen[0]?.id ?? null })}><Copy /><span className="typ-body hidden sm:inline">Copy</span></Button>
      <Button variant="ghost" size="sm" disabled={chosen.length !== 1} onClick={() => props.change({ dialog: "share", item: chosen[0]?.id ?? null })}><Share2 /><span className="typ-body hidden sm:inline">Share</span></Button>
      <Button variant={trash ? "ghost" : "outlineDanger"} size="sm" onClick={() => props.change({ dialog: trash ? "restore" : "delete", item: chosen[0]?.id ?? null })}>{trash ? <RotateCcw /> : <Trash2 />}<span className="typ-body hidden sm:inline">{trash ? "Restore" : "Trash"}</span></Button>
      <Button variant="ghost" size="sm" onClick={clear}>Clear</Button>
    </FloatingToolbar> : null}

    {view === "list" ? <div className="overflow-x-auto rounded-lg border border-outline bg-card"><table className="w-full min-w-[680px] border-collapse text-left"><caption className="sr-only">Files and folders. Enter opens item details and Space selects it. Double-click opens a folder or file preview.</caption><thead className="border-b border-outline"><tr><th className="typ-caption w-12 px-3 py-3"><span className="typ-body sr-only">Select</span></th><Head label="Name" name="name" sort={sort} direction={direction} setSort={setSort} /><Head label="Size" name="size" sort={sort} direction={direction} setSort={setSort} className="w-28" /><Head label="Kind" name="kind" sort={sort} direction={direction} setSort={setSort} className="w-32" /><Head label={trash ? "Deleted" : "Modified"} name="updated" sort={sort} direction={direction} setSort={setSort} className="w-40" /><th className="typ-caption w-12"><span className="typ-body sr-only">Actions</span></th></tr></thead><tbody>{sorted.map((node, index) => <tr key={node.id} data-file={node.id} tabIndex={index === 0 ? 0 : -1} aria-selected={selected.has(node.id)} className="group border-b border-outline outline-none last:border-0 hover:bg-elevation-3 focus-visible:bg-elevation-3 aria-selected:bg-elevation-4" onKeyDown={(event) => keyboard(event, index)} onClick={() => inspect(node)} onDoubleClick={() => open(node)}><td className="typ-body px-3 py-3"><Checkbox onClick={(event) => event.stopPropagation()} aria-label={`Select ${node.name}`} checked={selected.has(node.id)} onCheckedChange={() => select(node.id)} /></td><td className="typ-body max-w-0 px-2 py-3"><div className="flex min-w-0 items-center gap-2"><button className="flex min-w-0 flex-1 items-center gap-3 rounded-sm text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => inspect(node)}><NodeIcon node={node} /><span className="typ-body truncate">{node.name}</span></button>{node.shared ? <span className="typ-caption inline-flex shrink-0" role="img" aria-label="Shared" title="Shared"><UserPlus className="size-4" /></span> : null}{node.driveName ? <Badge size="sm" className="max-w-32 truncate">{node.driveName}</Badge> : null}<IconButton variant="ghost" size="sm" className="shrink-0" label={node.starred ? `Unstar ${node.name}` : `Star ${node.name}`} onClick={() => props.update((current) => ({ ...current, nodes: current.nodes.map((n) => n.id === node.id ? { ...n, starred: !n.starred } : n) }))}><Star fill={node.starred ? "currentColor" : "none"} /></IconButton></div></td><td className="typ-caption px-2 py-3">{bytes(node.size)}</td><td className="typ-caption px-2 py-3">{nodeType(node)}</td><td className="typ-caption px-2 py-3">{date(node.deletedAt ?? node.modified)}</td><td className="typ-body px-2 py-2"><FileMenu node={node} props={props} trash={trash} /></td></tr>)}</tbody></table></div> : <div className={compact ? "grid grid-cols-[repeat(auto-fill,minmax(min(10rem,100%),1fr))] gap-3" : "grid grid-cols-[repeat(auto-fill,minmax(min(11.5rem,100%),1fr))] gap-4"} role="list">{sorted.map((node, index) => <Card key={node.id} data-file={node.id} role="listitem" tabIndex={index === 0 ? 0 : -1} aria-selected={selected.has(node.id)} className="group flex min-h-48 flex-col outline-none transition-colors hover:border-ink-muted focus-visible:outline-2 focus-visible:outline-ion-deep aria-selected:border-ion-deep" onKeyDown={(event) => keyboard(event, index)} onClick={() => inspect(node)} onDoubleClick={() => open(node)}><div className="flex items-center justify-between p-2"><Checkbox onClick={(event) => event.stopPropagation()} aria-label={`Select ${node.name}`} checked={selected.has(node.id)} onCheckedChange={() => select(node.id)} /><div className="flex"><IconButton size="sm" variant="ghost" label={node.starred ? "Remove star" : "Add star"} onClick={() => props.update((current) => ({ ...current, nodes: current.nodes.map((n) => n.id === node.id ? { ...n, starred: !n.starred } : n) }))}><Star fill={node.starred ? "currentColor" : "none"} /></IconButton><FileMenu node={node} props={props} trash={trash} /></div></div><button onClick={() => inspect(node)} className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 rounded-sm px-4 pb-4 text-center outline-none focus-visible:bg-elevation-3"><NodeIcon node={node} large /><span className="typ-body-bold line-clamp-2 max-w-full break-words">{node.name}</span><span className="typ-caption">{nodeType(node)}{node.size ? ` · ${bytes(node.size)}` : ""}</span></button><div className="flex items-center justify-between border-t border-outline px-3 py-2"><Text type="caption">{date(node.deletedAt ?? node.modified)}</Text>{node.shared ? <span className="typ-caption inline-flex shrink-0" role="img" aria-label="Shared" title="Shared"><UserPlus className="size-4" /></span> : null}</div></Card>)}</div>}
  </div>;
}

function Head({ label, name, sort, direction, setSort, className = "" }: { label: string; name: SortKey; sort: SortKey; direction: SortDirection; setSort(value: SortKey): void; className?: string }) {
  const Icon = sort !== name ? ArrowUpDown : direction === "asc" ? ArrowUp : ArrowDown;
  return <th aria-sort={sort === name ? direction === "asc" ? "ascending" : "descending" : "none"} className={`typ-caption px-2 py-3 ${className}`}><button className="inline-flex items-center gap-1.5 rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" onClick={() => setSort(name)}>{label}<Icon className="size-3.5" /></button></th>;
}

export function MockDialog({ title, description, close, children, footer }: { title: string; description?: string; close(): void; children: ReactNode; footer?: ReactNode }) {
  return <Dialog open onOpenChange={(open) => !open && close()}><DialogContent size="lg" scroll="body"><DialogHeader><DialogTitle>{title}</DialogTitle>{description ? <DialogDescription>{description}</DialogDescription> : null}</DialogHeader>{children}{footer ? <DialogFooter>{footer}</DialogFooter> : null}</DialogContent></Dialog>;
}

export function DoneButton({ children = "Done", onClick }: { children?: ReactNode; onClick(): void }) {
  return <Button onClick={onClick}><Check />{children}</Button>;
}

export function LinkStatus({ active = true }: { active?: boolean }) {
  return <Badge tone={active ? "success" : "neutral"} size="sm">{active ? <Link2 /> : null}{active ? "Active" : "Expired"}</Badge>;
}

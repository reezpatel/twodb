import { FileSearch, Folder, FolderPlus, LayoutGrid, List, Search, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, EmptyState, Field, IconButton, Input, Select, Stack, Text } from "../../src";
import { drives, recent, sharedWithMe, trash as trashItems } from "./mock";
import { FileBrowser, LoadingFiles } from "./Files";
import { MainPage } from "./Shell";
import type { Node, ScreenProps } from "./types";

export function useSelection(page: string, details: string | null) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => setSelected(new Set()), [page, details]);
  return { selected, select: (id: string) => setSelected((before) => { const next = new Set(before); if (next.has(id)) next.delete(id); else next.add(id); return next; }), clear: () => setSelected(new Set()) };
}

export function DrivePage(props: ScreenProps) {
  const match = props.page.match(/^\/twodrive\/d\/([^/]+)(?:\/f\/([^/]+))?/);
  const root = props.page === "/twodrive" || props.page === "/twodrive/";
  const drive = drives.find((item) => item.id === (root ? "personal" : match?.[1]));
  const folder = props.fixture.nodes.find((node) => node.id === match?.[2]);
  if (!drive || match?.[2] && (!folder || folder.drive !== drive.id || folder.kind !== "folder")) return <NotFound {...props} />;
  const parent = folder?.id ?? null;
  const items = props.fixture.nodes.filter((node) => node.drive === drive.id && node.parent === parent);
  const selection = useSelection(props.page, props.query.get("details"));
  const title = folder?.name ?? drive.name;
  if (props.state === "error") return <MainPage><Alert tone="danger" title="This folder could not be read" action={{ label: "Try again", onClick: () => props.change({ state: null }) }}>The last successful response is no longer available. Check your connection and try again.</Alert></MainPage>;
  return <MainPage><Stack gap="lg">

    {drive.state === "unavailable" ? <Alert tone="warning" title="This mount is not fully reachable">The last successful index is shown. Changes and fresh downloads may fail.</Alert> : null}
    <div className="flex flex-wrap items-center justify-between gap-3 pb-3"><div className="flex items-center gap-2"><Text as="h1" type="heading-5">{title}</Text>{drive.readOnly ? <Badge tone="neutral" size="sm">Read only</Badge> : null}</div><div className="flex items-center gap-2"><IconButton label="Upload files" variant="outline" size="md" disabled={drive.readOnly || drive.access === "view"} onClick={() => props.change({ dialog: "upload" })}><Upload className="size-3.5" strokeWidth={1.5} /></IconButton><IconButton label="New folder" variant="outline" size="md" disabled={drive.readOnly || drive.access === "view"} onClick={() => props.change({ dialog: "new-folder" })}><FolderPlus className="size-3.5" strokeWidth={1.5} /></IconButton><div className="flex items-center gap-1"><IconView mode="list" active={props.query.get("view") !== "grid"} onClick={() => props.change({ view: "list" })} /><IconView mode="grid" active={props.query.get("view") === "grid"} onClick={() => props.change({ view: "grid" })} /></div></div></div>
    {props.state === "loading" ? <LoadingFiles /> : props.state === "empty" || !items.length ? <EmptyState size="md" icon={<Folder />} title={drive.readOnly ? "This folder is empty" : "A fresh folder"} description={drive.readOnly ? "There are no indexed files in this part of the mount." : "Create a folder, choose files to upload, or drop an entire folder here."} action={drive.readOnly ? undefined : <Button variant="secondary" onClick={() => props.change({ dialog: "new-folder" })}><FolderPlus />New folder</Button>} /> : <FileBrowser {...props} {...selection} items={items} />}
    {props.query.get("more") === "1" ? <Button variant="secondary" className="self-center" onClick={() => { props.change({ more: null }); props.toast("All available mock items are loaded.", "info"); }}>Load more</Button> : null}
  </Stack></MainPage>;
}

function IconView({ mode, active, onClick }: { mode: "list" | "grid"; active: boolean; onClick(): void }) {
  return <Button size="iconMd" variant={active ? "selected" : "ghost"} aria-label={`${mode === "list" ? "List" : "Grid"} view`} aria-pressed={active} onClick={onClick}>{mode === "list" ? <List /> : <LayoutGrid />}</Button>;
}

export function CollectionPage(props: ScreenProps & { kind: "recent" | "starred" | "shared" }) {
  const items = props.kind === "recent" ? recent : props.kind === "starred" ? props.fixture.nodes.filter((node) => node.starred) : sharedWithMe;
  const copy = props.kind === "recent" ? { title: "Recent", empty: "Nothing opened recently", detail: "Open a file or folder and it will appear here." } : props.kind === "starred" ? { title: "Starred", empty: "No starred items", detail: "Use the star action on any file or folder to find it quickly here." } : { title: "Shared with me", empty: "Nothing has been shared with you", detail: "When someone adds you as a viewer or editor, accessible items will appear here." };
  const selection = useSelection(props.page, props.query.get("details"));
  return <MainPage><Stack gap="lg"><FileToolbar title={copy.title} props={props} />{props.state === "loading" ? <LoadingFiles /> : props.state === "empty" || !items.length ? <EmptyState size="md" title={copy.empty} description={copy.detail} /> : <FileBrowser {...props} {...selection} items={items} />}</Stack></MainPage>;
}

function FileToolbar({ title, props, children }: { title: string; props: ScreenProps; children?: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 pb-3"><Text as="h1" type="heading-5">{title}</Text><div className="flex items-center gap-2">{children}<IconView mode="list" active={props.query.get("view") !== "grid"} onClick={() => props.change({ view: "list" })} /><IconView mode="grid" active={props.query.get("view") === "grid"} onClick={() => props.change({ view: "grid" })} /></div></div>;
}

export function SearchPage(props: ScreenProps) {
  const initial = props.query.get("q") ?? "";
  const [text, setText] = useState(initial);
  useEffect(() => setText(initial), [initial]);
  const kind = props.query.get("kind") ?? "";
  const drive = props.query.get("drive") ?? "";
  const items = useMemo(() => props.fixture.nodes.filter((node) => (!initial || `${node.name} ${nodeTypeText(node)}`.toLowerCase().includes(initial.toLowerCase())) && (!kind || node.kind === kind) && (!drive || node.drive === drive)), [props.fixture.nodes, initial, kind, drive]);
  const selection = useSelection(props.page + initial, props.query.get("details"));
  return <MainPage><Stack gap="lg"><FileToolbar title="Search" props={props} />
    <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(event) => { event.preventDefault(); props.change({ q: text }); }}><Field label="Search names" className="min-w-0 flex-1"><Input type="search" size="lg" value={text} onChange={(event) => setText(event.target.value)} placeholder="Try a project, invoice, or folder name" /></Field><Button type="submit" size="lg" disabled={!text.trim()}><Search />Search</Button></form>
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Drive"><Select value={drive} onValueChange={(value) => props.change({ drive: value })} options={[{ value: "", label: "All accessible drives" }, ...drives.map((item) => ({ value: item.id, label: item.name }))]} /></Field><Field label="Type"><Select value={kind} onValueChange={(value) => props.change({ kind: value })} options={[{ value: "", label: "Files & folders" }, { value: "file", label: "Files only" }, { value: "folder", label: "Folders only" }]} /></Field></div>
    {props.state === "error" ? <Alert tone="danger" title="Search failed" action={{ label: "Try again", onClick: () => props.change({ state: null }) }}>No changes were made. Try the same search again.</Alert> : !initial ? <EmptyState size="md" icon={<FileSearch />} title="Search across your workspace" description="Enter a name to see results. Access is checked for every item." /> : props.state === "loading" ? <LoadingFiles /> : !items.length ? <EmptyState size="md" icon={<Search />} title={`No results for “${initial}”`} description="Try another name, remove a filter, or search a different drive." /> : <><Text type="caption">{items.length} results for “{initial}”</Text><FileBrowser {...props} {...selection} items={items} /></>}
  </Stack></MainPage>;
}

function nodeTypeText(node: Node) { return node.mime.replaceAll("/", " "); }

export function TrashPage(props: ScreenProps) {
  const [drive, setDrive] = useState("");
  const items = trashItems.filter((node) => !drive || node.drive === drive);
  const selection = useSelection(props.page + drive, props.query.get("details"));
  return <MainPage><Stack gap="lg"><FileToolbar title="Trash" props={props}><IconButton label="Empty trash" variant="danger" size="md" disabled={!items.length} onClick={() => props.change({ dialog: "empty-trash" })}><Trash2 /></IconButton></FileToolbar>
    <Field label="Drive" className="max-w-sm"><Select value={drive} onValueChange={setDrive} options={[{ value: "", label: "All accessible drives" }, ...drives.filter((item) => item.kind !== "mount").map((item) => ({ value: item.id, label: item.name }))]} /></Field>
    {props.state === "empty" ? <EmptyState size="md" title="Trash is empty" description="Deleted files and folders from My Files and shared drives will appear here." /> : <FileBrowser {...props} {...selection} items={items} trash />}
  </Stack></MainPage>;
}

export function NotFound(props: ScreenProps) {
  return <MainPage><EmptyState icon={<Folder />} title="This TwoDrive screen is not here" description="The item may have moved, or this design preview does not have a mock for it." action={<Button variant="secondary" onClick={() => props.go("/twodrive/d/personal")}>Back to My Files</Button>} /></MainPage>;
}

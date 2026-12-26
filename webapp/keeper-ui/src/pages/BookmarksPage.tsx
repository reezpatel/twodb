import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Button, Card, CardContent, Checkbox, Field, FormDialog, Input, KeeperFolderTree, KeeperLinkRow, Page, PageHeader, Select, Stack, Text, useLargeViewport, type KeeperFolderNode } from "@twodb/blocks";
import { FolderInput, ListChecks, Plus, Search, Tags, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { displayTitle, filterBookmarks, folderPath, folderTree, sourceLabel, tagsFor } from "../domain.ts";
import { useLibrary, useRefresh } from "../hooks.ts";
import type { BookmarkId, BookmarkQuery, BookmarkSort, FolderId, Source } from "../types.ts";
import { NoResults, ProblemPage } from "../parts/Status.tsx";

export function BookmarksPage({ onAdd }: { onAdd: (folder?: string | null) => void }) {
  const library = useLibrary();
  const { data } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const large = useLargeViewport();
  const { toast } = useToasts();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<Set<BookmarkId>>(new Set());
  const [newFolder, setNewFolder] = useState<string | null | undefined>(undefined);
  const [moving, setMoving] = useState(false);
  const [bulkFolder, setBulkFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showTree, setShowTree] = useState(!large);
  const folderParam = params.get("folder");
  const folder = folderParam === "unsorted" ? "" : folderParam;
  const query: BookmarkQuery = {
    text: params.get("q") ?? "", folder: (folder || null) as FolderId | null,
    recursive: params.get("recursive") !== "0", tags: params.getAll("tag") as BookmarkQuery["tags"],
    source: (["manual", "chrome", "import"].includes(params.get("source") ?? "") ? params.get("source") : "all") as Source | "all",
    archived: params.get("archived") === "1", sort: (["created", "title", "place", "url"].includes(params.get("sort") ?? "") ? params.get("sort") : "created") as BookmarkSort,
    after: null, count: 100,
  };
  const setQuery = (next: Partial<{ text: string; folder: string | null; recursive: boolean; tags: string[]; source: string; archived: boolean; sort: string }>) => {
    const value = { text: query.text, folder, recursive: query.recursive, tags: query.tags as string[], source: query.source, archived: query.archived, sort: query.sort, ...next };
    const p = new URLSearchParams();
    if (value.text) p.set("q", value.text);
    if (value.folder === "") p.set("folder", "unsorted"); else if (value.folder) p.set("folder", value.folder);
    if (value.folder && !value.recursive) p.set("recursive", "0");
    value.tags.forEach((tag) => p.append("tag", tag));
    if (value.source !== "all") p.set("source", value.source);
    if (value.archived) p.set("archived", "1");
    if (value.sort !== "created") p.set("sort", value.sort);
    setParams(p, { replace: true }); setSelected(new Set());
  };
  const bookmarks = useMemo(() => library.data ? filterBookmarks(library.data.bookmarks, library.data.folders, library.data.tags, library.data.links, { ...query, recursive: folder === null ? true : query.recursive }) : [], [library.data, query.text, query.folder, query.recursive, query.tags.join(), query.source, query.archived, query.sort, folder]);
  const nodes: KeeperFolderNode[] = useMemo(() => library.data ? folderTree(library.data.folders, library.data.bookmarks).map(convertNode) : [], [library.data]);
  if (library.error && !library.data) return <ProblemPage error={library.error} retry={() => void library.refetch()} />;
  const currentFolder = folder ? library.data?.folders.find((f) => f.id === folder) : undefined;
  const path = library.data ? folderPath(query.folder, library.data.folders) : [];
  const unsorted = library.data?.bookmarks.filter((b) => !b.archived && b.folder_id === null).length ?? 0;
  const toggle = (id: BookmarkId) => setSelected((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const bulkMove = async () => {
    setBusy(true); setError("");
    try { await data.orderBookmarks([...selected].map((id) => ({ id, folder: (bulkFolder || null) as FolderId | null, place: {} }))); await refresh(); toast(`${selected.size} ${selected.size === 1 ? "bookmark" : "bookmarks"} moved.`); setSelected(new Set()); setMoving(false); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const folderOptions = library.data ? [{ value: "", label: "Unsorted" }, ...library.data.folders.filter((f) => !f.archived).sort((a, b) => a.name.localeCompare(b.name)).map((f) => ({ value: f.id as string, label: f.name }))] : [];
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      <PageHeader title="Your private library" description="Nested folders, intentional duplicates, personal notes and tags. A bookmark is its own row—not a canonical URL." actions={<Button onClick={() => onAdd(folder === null ? undefined : folder)}><Plus /> Add bookmark</Button>} />
      {error ? <Alert tone="danger" className="mb-4" title="The library was not changed">{error}</Alert> : null}
      <div className="grid min-w-0 gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
        {large || showTree ? <Card className="self-start md:sticky md:top-0"><CardContent className="p-3"><Stack direction="row" align="center" justify="between" className="md:hidden"><Text variant="label">Folders</Text><Button variant="quiet" size="iconSm" aria-label="Close folder navigation" onClick={() => setShowTree(false)}><X /></Button></Stack><KeeperFolderTree nodes={nodes} selected={folder} onSelect={(id) => { setQuery({ folder: id }); if (!large) setShowTree(false); }} onNewFolder={(parent) => setNewFolder(parent)} allCount={library.data?.bookmarks.filter((b) => !b.archived).length} unsortedCount={unsorted} /></CardContent></Card> : null}
        {large || !showTree ? <Stack gap="md" className="min-w-0">
          {!large ? <Button variant="outline" size="sm" align="start" className="w-fit" onClick={() => setShowTree(true)}><FolderInput /> {currentFolder?.name ?? (folder === "" ? "Unsorted" : "All bookmarks")}</Button> : null}
          {path.length ? <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1 text-xs text-ink-muted"><button className="hover:underline" onClick={() => setQuery({ folder: null })}>Library</button>{path.map((f) => <span key={f.id} className="inline-flex items-center gap-1"><span aria-hidden>/</span><button className="hover:underline" onClick={() => setQuery({ folder: f.id })}>{f.name}</button></span>)}</nav> : null}
          <Card><CardContent className="grid gap-3 p-3 lg:grid-cols-[minmax(200px,1fr)_150px_150px_130px]">
            <Input aria-label="Search bookmarks" value={query.text} onChange={(e) => setQuery({ text: e.target.value })} placeholder="Search title, URL, note or tag…" startIcon={<Search />} />
            <Select aria-label="Filter bookmark source" value={query.source} onValueChange={(source) => setQuery({ source })} options={[{ value: "all", label: "All sources" }, { value: "manual", label: "Manual" }, { value: "chrome", label: "Chrome" }, { value: "import", label: "Imported" }]} />
            <Select aria-label="Filter bookmark tag" value={query.tags[0] ?? ""} onValueChange={(tag) => setQuery({ tags: tag ? [tag] : [] })} options={[{ value: "", label: "All tags" }, ...(library.data?.tags ?? []).map((tag) => ({ value: tag.id as string, label: tag.name }))]} />
            <Select aria-label="Sort bookmarks" value={query.sort} onValueChange={(sort) => setQuery({ sort })} options={[{ value: "created", label: "Newest" }, { value: "title", label: "Title" }, { value: "place", label: "Manual order" }, { value: "url", label: "URL" }]} />
          </CardContent></Card>
          <Stack direction="row" align="center" justify="between" gap="sm" wrap>
            <Stack direction="row" align="center" gap="sm"><Badge size="sm" icon={<Tags />}>{bookmarks.length} shown</Badge>{query.archived ? <Badge size="sm" tone="warning">Archived</Badge> : null}{currentFolder ? <Badge size="sm">{currentFolder.name}</Badge> : null}</Stack>
            <Stack direction="row" gap="xs" wrap>{folder ? <Button variant="link" size="sm" onClick={() => setQuery({ recursive: !query.recursive })}>{query.recursive ? "Including subfolders" : "Direct bookmarks only"}</Button> : null}<Button variant={selected.size ? "selectedHighlight" : "outline"} size="sm" onClick={() => setSelected(selected.size ? new Set() : new Set(bookmarks.map((b) => b.id)))}><ListChecks />{selected.size ? `${selected.size} selected` : "Select all shown"}</Button><Button variant={query.archived ? "selectedHighlight" : "outline"} size="sm" onClick={() => setQuery({ archived: !query.archived })}>{query.archived ? "View active" : "Archived"}</Button></Stack>
          </Stack>
          {selected.size ? <Alert tone="info" title={`${selected.size} selected`} action={{ label: "Move to folder", onClick: () => setMoving(true) }}>Bulk move uses stable bookmark ids and leaves URL/title/note/tags untouched.</Alert> : null}
          {library.isPending ? <Text role="status" variant="muted">Loading private bookmarks…</Text> : bookmarks.length ? <Card><CardContent className="p-1"><ul aria-label="Bookmarks" className="divide-y divide-outline">{bookmarks.map((bookmark) => <li key={bookmark.id} className="relative"><label className="absolute top-3 left-1 z-10 flex size-11 items-center justify-center" aria-label={`Select ${displayTitle(bookmark)}`}><Checkbox checked={selected.has(bookmark.id)} onCheckedChange={() => toggle(bookmark.id)} /></label><div className="pl-10"><KeeperLinkRow title={displayTitle(bookmark)} url={bookmark.url} note={bookmark.note} tags={library.data ? tagsFor(bookmark, library.data.tags, library.data.links).map((tag) => ({ id: tag.id, label: tag.name })) : []} badges={<><Badge size="sm">{sourceLabel(bookmark.source)}</Badge>{bookmark.archived ? <Badge size="sm" tone="warning">Archived</Badge> : null}</>} onOpen={() => navigate(`/bookmarks/${bookmark.id}`)} onExternal={() => window.open(bookmark.url, "_blank", "noopener,noreferrer")} /></div></li>)}</ul></CardContent></Card> : <NoResults filtered={!!query.text || query.tags.length > 0 || query.source !== "all" || folder !== null} clear={() => setParams({})} title={query.archived ? "No archived bookmarks in this view" : undefined} description={query.archived ? "Archived bookmarks also appear in Deleted with their original restore location." : undefined} />}
          {library.data?.bookmarks.some((b, _, all) => all.some((other) => other.id !== b.id && other.url === b.url && other.folder_id !== b.folder_id)) ? <Text variant="tiny">Duplicate URLs are preserved. Move or archive rows explicitly; Keeper never merges them by normalized URL.</Text> : null}
        </Stack> : null}
      </div>
      {newFolder !== undefined ? <NewFolderDialog parent={newFolder} onClose={() => setNewFolder(undefined)} /> : null}
      {moving ? <FormDialog open onOpenChange={(open) => !open && !busy && setMoving(false)} title={`Move ${selected.size} ${selected.size === 1 ? "bookmark" : "bookmarks"}`} description="The selected rows move together. No URL or duplicate-row merging occurs." submitLabel="Move bookmarks" busy={busy} error={error} onSubmit={() => void bulkMove()}><Field label="Destination folder"><Select value={bulkFolder} onValueChange={setBulkFolder} searchable options={folderOptions} /></Field></FormDialog> : null}
    </Page>
  );
}
function convertNode(node: ReturnType<typeof folderTree>[number]): KeeperFolderNode { return { folder: { id: node.folder.id, name: node.folder.name, parentId: node.folder.parent_id, count: node.bookmarks }, count: node.bookmarks, children: node.children.map(convertNode) }; }

function NewFolderDialog({ parent, onClose }: { parent: string | null; onClose: () => void }) {
  const { data } = useKeeper(); const refresh = useRefresh(); const { toast } = useToasts();
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const save = async () => { if (!name.trim()) { setError("Folder name is required."); return; } setBusy(true); setError(""); try { await data.createFolder(newId<"BookmarkFolderRow">() as FolderId, name.trim(), parent as FolderId | null); await refresh(); toast("Folder created."); onClose(); } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); } };
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title={parent ? "New nested folder" : "New top-level folder"} description="Folders are private and can be nested. Empty Unsorted is not a Chrome root." submitLabel="Create folder" busy={busy} error={error} onSubmit={() => void save()}><Field label="Folder name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field></FormDialog>;
}

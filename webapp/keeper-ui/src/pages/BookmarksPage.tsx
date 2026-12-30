import { messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Button, Card, CardContent, Field, FormDialog, Input, Textarea, BookmarkFileTree, KeeperBookmarkRow, KeeperFolderRow, KeeperMoveDialog, flattenLibraryFolders, canMoveLibraryFolder, planLibraryMove, useLibrarySelection, type KeeperMoveSelection, Page, PageHeader, Select, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { FolderInput, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { checkedNote, checkedTitle, checkedUrl, displayTitle, filterBookmarks, flattenFolders, folderPath, folderTree } from "../domain.ts";
import { useLibrary, useRefresh } from "../hooks.ts";
import type { BookmarkPatch, BookmarkQuery, BookmarkRow, FolderId } from "../types.ts";
import { NoResults, ProblemPage } from "../parts/Status.tsx";

export function BookmarksPage({ onAdd }: { onAdd: (folder?: string | null) => void }) {
  const library = useLibrary();
  const { data } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const large = useLargeViewport();
  const { toast } = useToasts();
  const [params, setParams] = useSearchParams();
  const [newFolder, setNewFolder] = useState<string | null | undefined>(undefined);
  const [deletingFolder, setDeletingFolder] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState<KeeperMoveSelection | null>(null);
  const [movingBusy, setMovingBusy] = useState(false);
  const [moveError, setMoveError] = useState("");
  const [editing, setEditing] = useState<BookmarkRow | null>(null);
  const [deletingBookmark, setDeletingBookmark] = useState<BookmarkRow | null>(null);
  const [error, setError] = useState("");
  const [showTree, setShowTree] = useState(!large);
  const folder = params.get("folder");
  const query: BookmarkQuery = {
    text: params.get("q") ?? "", folder: (folder || null) as FolderId | null,
    recursive: true, tags: [],
    source: "all",
    archived: false, sort: "created",
    after: null, count: 100,
  };
  const setQuery = (next: Partial<{ text: string; folder: string | null }>) => {
    const value = { text: query.text, folder, ...next };
    const p = new URLSearchParams();
    if (value.text) p.set("q", value.text);
    if (value.folder) p.set("folder", value.folder);
    setParams(p, { replace: true });
  };
  const bookmarks = useMemo(() => library.data ? filterBookmarks(library.data.bookmarks, library.data.folders, query) : [], [library.data, query.text, query.folder]);
  const folders = useMemo(() => library.data ? folderTree(library.data.folders, library.data.bookmarks).flatMap(flatFolder) : [], [library.data]);
  const folderRows = useMemo(() => library.data ? flattenLibraryFolders(folders, folder).filter(({ folder: item }) => !item.archived) : [], [library.data, folder]);
  const visible = useMemo(() => [...folderRows.map(({ folder: item }) => ({ id: item.id, kind: "folder" as const })), ...bookmarks.map((bookmark) => ({ id: bookmark.id as string, kind: "bookmark" as const }))], [folderRows, bookmarks]);
  const selection = useLibrarySelection(visible);
  if (library.error && !library.data) return <ProblemPage error={library.error} retry={() => void library.refetch()} />;
  const currentFolder = folder ? library.data?.folders.find((f) => f.id === folder) : undefined;
  const path = library.data ? folderPath(query.folder, library.data.folders) : [];
  const move = async (destination: string | null, items: KeeperMoveSelection) => {
    if (!library.data) return;
    setMovingBusy(true); setMoveError("");
    try {
      const plan = planLibraryMove(destination, items, libraryFolders, Object.fromEntries(library.data.bookmarks.map((bookmark) => [bookmark.id, bookmark.folder_id])));
      for (const id of plan.folderMoves) await data.moveFolder(id as FolderId, destination as FolderId | null);
      if (plan.bookmarkMoves.length) await data.orderBookmarks(plan.bookmarkMoves.map((id) => ({ id: id as never, folder: destination as FolderId | null, place: {} })));
      await refresh(); selection.clear(); setMoving(null); toast("Selection moved. Nested folder contents stayed together.");
    } catch (cause) { setMoveError(messageOf(cause)); } finally { setMovingBusy(false); }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a" && event.target instanceof Element && event.target.closest('[aria-label="Bookmarks"]') && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || (event.target as HTMLElement).isContentEditable)) { event.preventDefault(); selection.selectAll(); }
      if (event.key === "Escape") selection.clear();
    };
    document.addEventListener("keydown", listener); return () => document.removeEventListener("keydown", listener);
  });
  const libraryFolders = (library.data?.folders ?? []).map((item) => ({ id: item.id as string, name: item.name, parent: item.parent_id as string | null, archived: item.archived }));
  const archiveBookmark = async () => {
    if (!deletingBookmark) return;
    setDeleting(true); setError("");
    try { await data.archiveBookmark(deletingBookmark.id, true); await refresh(); toast("Bookmark moved to Deleted. Chrome is not changed implicitly."); setDeletingBookmark(null); }
    catch (cause) { setError(messageOf(cause)); } finally { setDeleting(false); }
  };
  const deleteFolder = async () => {
    if (!deletingFolder) return;
    setDeleting(true); setError("");
    try {
      await data.archiveFolder(deletingFolder.id as FolderId, true);
      if (folder === deletingFolder.id) setQuery({ folder: null });
      await refresh(); toast("Folder moved to Deleted. Its bookmarks can be recovered."); setDeletingFolder(null);
    } catch (cause) { setError(messageOf(cause)); } finally { setDeleting(false); }
  };
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      <PageHeader title="Your private library" description="Nested folders, intentional duplicates, personal notes. A bookmark is its own row—not a canonical URL." actions={<Button onClick={() => onAdd(folder === null ? undefined : folder)}><Plus /> Add bookmark</Button>} />
      {error ? <Alert tone="danger" className="mb-4" title="The library was not changed">{error}</Alert> : null}
      <div className="grid min-w-0 gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
        {large || showTree ? <div className="min-w-0 self-start md:sticky md:top-0"><Stack direction="row" align="center" justify="between" className="md:hidden"><Text variant="label">Folders</Text><Button variant="quiet" size="iconSm" aria-label="Close folder navigation" onClick={() => setShowTree(false)}><X /></Button></Stack><BookmarkFileTree folders={folders} selected={folder} onSelect={(id) => { setQuery({ folder: id }); if (!large) setShowTree(false); }} onNewFolder={(parent) => setNewFolder(parent)} onDeleteFolder={setDeletingFolder} onMoveFolder={(item) => { setMoveError(""); setMoving({ bookmarks: [], folders: [item.id] }); }} onDrop={(destination, items) => { setMoving(items); void move(destination === "__keeper_root__" ? null : destination, items); }} canDrop={(destination, items) => destination === "__keeper_root__" ? true : items.folders.every((id) => !canMoveLibraryFolder(id, destination, libraryFolders))} /></div> : null}
        {large || !showTree ? <Stack gap="md" className="min-w-0">
          {!large ? <Button variant="outline" size="sm" align="start" className="w-fit" onClick={() => setShowTree(true)}><FolderInput /> {currentFolder?.name ?? "Bookmarks"}</Button> : null}
          {path.length ? <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1 text-xs text-ink-muted"><button className="hover:underline" onClick={() => setQuery({ folder: null })}>Library</button>{path.map((f) => <span key={f.id} className="inline-flex items-center gap-1"><span aria-hidden>/</span><button className="hover:underline" onClick={() => setQuery({ folder: f.id })}>{f.name}</button></span>)}</nav> : null}
          <div>
            <Input aria-label="Search bookmarks" value={query.text} onChange={(e) => setQuery({ text: e.target.value })} placeholder="Search title, URL or note…" startIcon={<Search />} />
          </div>
          <Stack direction="row" align="center" justify="between" gap="sm" wrap>
            <Stack direction="row" align="center" gap="sm"><Badge size="sm">{bookmarks.length} shown</Badge>{currentFolder ? <Badge size="sm">{currentFolder.name}</Badge> : null}{selection.selected.bookmarks.length + selection.selected.folders.length ? <Badge size="sm" tone="info">{selection.selected.bookmarks.length + selection.selected.folders.length} selected</Badge> : null}</Stack>
            <Stack direction="row" gap="xs"><Button variant="outline" size="sm" onClick={selection.selectAll}>Select all</Button>{selection.selected.bookmarks.length + selection.selected.folders.length ? <Button variant="outline" size="sm" onClick={() => { setMoveError(""); setMoving(selection.selected); }}>Move selected</Button> : null}</Stack>
          </Stack>
          {library.isPending ? <Text role="status" variant="muted">Loading private bookmarks…</Text> : <Card><CardContent className="p-1"><ul aria-label="Bookmarks" className="divide-y divide-outline">
            {folderRows.map(({ folder: item, depth }) => <KeeperFolderRow key={item.id} name={`${"— ".repeat(depth)}${item.name}`} selected={selection.selected.folders.includes(item.id)} selection={{ label: `Select ${item.name}`, onClick: (event) => selection.choose(item.id, "folder", event) }} onOpen={() => setQuery({ folder: item.id })} onMove={() => { setMoveError(""); setMoving(selection.forDrag(item.id, "folder")); }} dragSelection={selection.forDrag(item.id, "folder")} />)}
            {bookmarks.map((bookmark) => <KeeperBookmarkRow key={bookmark.id} title={displayTitle(bookmark)} url={bookmark.url} selected={selection.selected.bookmarks.includes(bookmark.id)} selection={{ label: `Select ${displayTitle(bookmark)}`, onClick: (event) => selection.choose(bookmark.id, "bookmark", event) }} onOpen={() => navigate(`/bookmarks/${bookmark.id}`)} onExternal={() => window.open(bookmark.url, "_blank", "noopener,noreferrer")} onEdit={() => setEditing(bookmark)} onDelete={() => setDeletingBookmark(bookmark)} onMove={() => { setMoveError(""); setMoving(selection.forDrag(bookmark.id, "bookmark")); }} dragSelection={selection.forDrag(bookmark.id, "bookmark")} />)}
          </ul></CardContent></Card>}
          {!library.isPending && !bookmarks.length && !folderRows.length ? <NoResults filtered={!!query.text || folder !== null} clear={() => setParams({})} /> : null}
          {library.data?.bookmarks.some((b, _, all) => all.some((other) => other.id !== b.id && other.url === b.url && other.folder_id !== b.folder_id)) ? <Text variant="tiny">Duplicate URLs are preserved. Edit or delete rows explicitly; Keeper never merges them by normalized URL.</Text> : null}
        </Stack> : null}
      </div>
      {newFolder !== undefined ? <NewFolderDialog parent={newFolder} onClose={() => setNewFolder(undefined)} /> : null}
      {deletingFolder ? <FormDialog open onOpenChange={(open) => !open && !deleting && setDeletingFolder(null)} title={`Delete ${deletingFolder.name}?`} description="The folder and its bookmarks move to Deleted, where you can recover them." submitLabel="Delete folder" submitVariant="danger" busy={deleting} error={error} onSubmit={() => void deleteFolder()}><Text variant="caption">Bookmarks are not permanently erased. Restore the folder from Deleted to bring back its contents.</Text></FormDialog> : null}
      {moving ? <KeeperMoveDialog title={`Move ${moving.bookmarks.length + moving.folders.length} items`} folders={flattenLibraryFolders(libraryFolders).map(({ folder: item, depth }) => ({ id: item.id, name: `${"— ".repeat(depth)}${item.name}`, disabled: moving.folders.some((id) => canMoveLibraryFolder(id, item.id, libraryFolders)) }))} busy={movingBusy} error={moveError} onMove={(destination) => void move(destination, moving)} onClose={() => { setMoving(null); setMoveError(""); }} /> : null}
      {editing ? <EditBookmarkDialog bookmark={editing} folders={library.data?.folders ?? []} onClose={() => setEditing(null)} /> : null}
      {deletingBookmark ? <FormDialog open onOpenChange={(open) => !open && !deleting && setDeletingBookmark(null)} title={`Delete ${displayTitle(deletingBookmark)}?`} description="The bookmark moves to Deleted, where you can recover it." submitLabel="Delete bookmark" submitVariant="danger" busy={deleting} error={error} onSubmit={() => void archiveBookmark()}><Text variant="caption">This does not automatically remove the bookmark from Chrome.</Text></FormDialog> : null}
    </Page>
  );
}
function flatFolder(node: ReturnType<typeof folderTree>[number]): { id: string; name: string; parent: string | null }[] { return [{ id: node.folder.id, name: node.folder.name, parent: node.folder.parent_id }, ...node.children.flatMap(flatFolder)]; }

function NewFolderDialog({ parent, onClose }: { parent: string | null; onClose: () => void }) {
  const { data } = useKeeper(); const refresh = useRefresh(); const { toast } = useToasts();
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const save = async () => { if (!name.trim()) { setError("Folder name is required."); return; } setBusy(true); setError(""); try { await data.createFolder(newId<"BookmarkFolderRow">() as FolderId, name.trim(), parent as FolderId | null); await refresh(); toast("Folder created."); onClose(); } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); } };
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title={parent ? "New nested folder" : "New top-level folder"} description="Folders are private and can be nested. Bookmarks at the root remain unfiled and can be moved later." submitLabel="Create folder" busy={busy} error={error} onSubmit={() => void save()}><Field label="Folder name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field></FormDialog>;
}

function EditBookmarkDialog({ bookmark, folders, onClose }: { bookmark: BookmarkRow; folders: import("../types.ts").BookmarkFolderRow[]; onClose: () => void }) {
  const { data, demo } = useKeeper(); const refresh = useRefresh(); const { toast } = useToasts();
  const [title, setTitle] = useState(bookmark.title); const [url, setUrl] = useState(bookmark.url);
  const [note, setNote] = useState(bookmark.note); const [folder, setFolder] = useState(bookmark.folder_id ?? "");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const options = [{ value: "", label: "Unsorted" }, ...flattenFolders(folderTree(folders)).map(({ folder: item, depth }) => ({ value: item.id as string, label: `${"— ".repeat(Math.min(depth, 8))}${item.name}`, text: item.name }))];
  const save = async () => {
    setBusy(true); setError("");
    try {
      const patch: BookmarkPatch = {};
      if (title !== bookmark.title) patch.title = checkedTitle(title);
      if (url !== bookmark.url) patch.url = checkedUrl(url);
      if (note !== bookmark.note) patch.note = checkedNote(note);
      if (folder !== (bookmark.folder_id ?? "")) patch.folder_id = (folder || null) as FolderId | null;
      if (Object.keys(patch).length) { await data.saveBookmark(bookmark.id, patch); await refresh(); }
      toast(demo ? "Bookmark updated in the labelled demo." : "Bookmark updated."); onClose();
    } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title="Edit bookmark" submitLabel="Save changes" busy={busy} error={error} onSubmit={() => void save()}>
    <Field label="Title"><Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
    <Field label="URL"><Input type="url" value={url} onChange={(event) => setUrl(event.target.value)} /></Field>
    <Field label="Note"><Textarea rows={4} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
    <Field label="Folder"><Select value={folder} onValueChange={setFolder} searchable options={options} /></Field>
  </FormDialog>;
}

import { ArrowLeft, ExternalLink, FolderPlus, Plus, Save, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, CardContent, Field, FormDialog, Grid, Input, BookmarkFileTree, KeeperBookmarkRow, KeeperFolderRow, KeeperLinkMetadata, PageHeader, Select, Stack, Text, Textarea } from "../../src";
import { folderName, type ScreenProps } from "./types";
import { Empty, Loading, LibraryError, StateNotice } from "./show";
import { flattenLibraryFolders, useLibrarySelection, canMoveLibraryFolder, planLibraryMove, KeeperMoveDialog, type KeeperMoveSelection } from "../../src/keeper";

function tree(fixture: ScreenProps["fixture"]) {
  return fixture.folders.filter((folder) => !folder.archived).map((folder) => ({ id: folder.id, name: folder.name, parent: folder.parent }));
}

export function BookmarksPage({ fixture, state, query, go, openDialog, update, toast }: ScreenProps) {
  const [editingBookmark, setEditingBookmark] = useState<string | null>(null);
  const [deletingBookmark, setDeletingBookmark] = useState<string | null>(null);
  const [moving, setMoving] = useState<KeeperMoveSelection | null>(null);
  const [moveError, setMoveError] = useState("");
  const [showTree, setShowTree] = useState(false);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const folder = query.get("folder");
  const text = query.get("q") ?? "";
  const descendants = (id: string | null): string[] => [id, ...fixture.folders.filter((item) => item.parent === id).flatMap((item) => descendants(item.id))].filter((id): id is string => id !== null);
  const folders = flattenLibraryFolders(fixture.folders, folder).filter(({ folder: item }) => !item.archived);
  let rows = fixture.bookmarks.filter((bookmark) => !bookmark.archived && folder === null || bookmark.folder === folder || descendants(folder).includes(bookmark.folder ?? "") && `${bookmark.title} ${bookmark.url} ${bookmark.note}`.toLowerCase().includes(text.toLowerCase()));
  if (state === "empty") rows = [];
  rows.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const selection = useLibrarySelection([...folders.map(({ folder }) => ({ id: folder.id, kind: "folder" as const })), ...rows.map((row) => ({ id: row.id, kind: "bookmark" as const }))]);
  useEffect(() => { selection.clear(); }, [folder]);
  const move = (destination: string | null, items: KeeperMoveSelection) => {
    const plan = (() => { try { return planLibraryMove(destination, items, fixture.folders, Object.fromEntries(fixture.bookmarks.map((bookmark) => [bookmark.id, bookmark.folder]))); } catch (cause) { setMoveError((cause as Error).message); return null; } })();
    if (!plan) return;
    update((current) => ({ ...current, folders: current.folders.map((item) => plan.folderMoves.includes(item.id) ? { ...item, parent: destination } : item), bookmarks: current.bookmarks.map((bookmark) => plan.bookmarkMoves.includes(bookmark.id) ? { ...bookmark, folder: destination } : bookmark) }));
    selection.clear(); setMoving(null); setMoveError(""); toast("Selection moved in this preview.");
  };
  const setQuery = (next: Record<string, string | null>) => { const q = new URLSearchParams(query); Object.entries(next).forEach(([key, value]) => value === null ? q.delete(key) : q.set(key, value)); go(`/keeper/bookmarks?${q}`); };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a" && event.target instanceof Element && event.target.closest('[aria-label="Bookmarks"]') && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || (event.target as HTMLElement).isContentEditable)) { event.preventDefault(); selection.selectAll(); }
      if (event.key === "Escape") selection.clear();
    };
    document.addEventListener("keydown", listener); return () => document.removeEventListener("keydown", listener);
  });
  if (state === "loading") return <Loading label="Loading your private library" />;
  if (state === "error") return <LibraryError />;
  return <>
    <PageHeader title="Your private library" description="Nested folders, intentional duplicates, and personal notes. Every bookmark is its own row." />
    <StateNotice state={state} />
    <div className="mt-4 grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className={`${showTree ? "block" : "hidden md:block"} min-w-0 self-start md:sticky md:top-0`}><BookmarkFileTree folders={tree(fixture)} selected={folder} onSelect={(id) => setQuery({ folder: id })} onNewFolder={(parent) => openDialog(parent ? `folder:${parent}` : "folder")} onDeleteFolder={setDeleting} onMoveFolder={(folder) => { setMoveError(""); setMoving({ bookmarks: [], folders: [folder.id] }); }} onDrop={(destination, items) => { setMoving(items); move(destination === "__keeper_root__" ? null : destination, items); }} canDrop={(destination, items) => destination === "__keeper_root__" ? true : items.folders.every((id) => !canMoveLibraryFolder(id, destination, fixture.folders))} /></aside>
      <Stack gap="md" className="min-w-0">
        <div><Input aria-label="Search bookmarks" value={text} onChange={(event) => setQuery({ q: event.target.value || null })} placeholder="Search titles, links, and notes…" startIcon={<Search />} /></div>
        <div className="flex flex-wrap items-center justify-between gap-2"><Text variant="caption">{rows.length} bookmarks{folder ? ` in ${folderName(fixture, folder)}` : ""}{selection.selected.bookmarks.length + selection.selected.folders.length ? ` · ${selection.selected.bookmarks.length + selection.selected.folders.length} selected` : ""}</Text><Stack direction="row" gap="xs"><Button size="sm" variant="outline" onClick={selection.selectAll}>Select all</Button>{selection.selected.bookmarks.length + selection.selected.folders.length ? <Button size="sm" variant="outline" onClick={() => { setMoveError("");  setMoving(selection.selected); }}>Move selected</Button> : null}<Button size="sm" variant="outline" className="md:hidden" onClick={() => setShowTree(!showTree)}><FolderPlus /> Folders</Button></Stack></div>
        <ul aria-label="Bookmarks" className="divide-y divide-outline">
          {folders.map(({ folder: item }) => <KeeperFolderRow key={item.id} name={item.name} selected={selection.selected.folders.includes(item.id)} selection={{ label: `Select ${item.name}`, onClick: (event) => selection.choose(item.id, "folder", event) }} onOpen={() => setQuery({ folder: item.id })} onMove={() => { setMoveError(""); setMoving(selection.forDrag(item.id, "folder")); }} dragSelection={selection.forDrag(item.id, "folder")} />)}
          {rows.map((bookmark) => <KeeperBookmarkRow key={bookmark.id} title={bookmark.title} url={bookmark.url} selected={selection.selected.bookmarks.includes(bookmark.id)} selection={{ label: `Select ${bookmark.title}`, onClick: (event) => selection.choose(bookmark.id, "bookmark", event) }} onOpen={() => go(`/keeper/bookmarks/${bookmark.id}`)} onExternal={() => toast("External links are disabled in this particle.", "info")} onEdit={() => setEditingBookmark(bookmark.id)} onDelete={() => setDeletingBookmark(bookmark.id)} onMove={() => { setMoveError(""); setMoving(selection.forDrag(bookmark.id, "bookmark")); }} dragSelection={selection.forDrag(bookmark.id, "bookmark")} />)}
        </ul>
        {!rows.length && !folders.length ? <Empty title={text || folder ? "No matching bookmarks" : "Your library is ready"} text="Save a link, or search another folder. Duplicates are intentionally kept separate." action={<Button onClick={() => openDialog("quick-add")}><Plus /> Add bookmark</Button>} /> : null}
      </Stack>
    </div>
    {moving ? <KeeperMoveDialog title={`Move ${moving.bookmarks.length + moving.folders.length} items`} folders={flattenLibraryFolders(fixture.folders).map(({ folder, depth }) => ({ id: folder.id, name: `${"— ".repeat(depth)}${folder.name}`, disabled: moving.folders.some((id) => canMoveLibraryFolder(id, folder.id, fixture.folders)) }))} error={moveError} onMove={(destination) => move(destination, moving)} onClose={() => { setMoving(null); setMoveError(""); }} /> : null}
    {editingBookmark ? <BookmarkEditor key={editingBookmark} fixture={fixture} id={editingBookmark} close={() => setEditingBookmark(null)} update={update} toast={toast} /> : null}
    {deletingBookmark ? <FormDialog open onOpenChange={(open) => !open && setDeletingBookmark(null)} title="Delete this bookmark?" description="The bookmark moves to Deleted, where you can recover it." submitLabel="Delete bookmark" submitVariant="danger" onSubmit={() => {
      update((current) => ({ ...current, bookmarks: current.bookmarks.map((bookmark) => bookmark.id === deletingBookmark ? { ...bookmark, archived: true } : bookmark) }));
      setDeletingBookmark(null); toast("Bookmark moved to Deleted in this preview.");
    }}><Text variant="caption">This does not automatically remove the bookmark from Chrome.</Text></FormDialog> : null}
    {deleting ? <FormDialog open onOpenChange={(open) => !open && setDeleting(null)} title={`Delete ${deleting.name}?`} description="The folder and its bookmarks move to Deleted, where you can recover them." submitLabel="Delete folder" submitVariant="danger" onSubmit={() => {
      const ids = new Set([deleting.id]);
      for (let changed = true; changed;) { changed = false; for (const folder of fixture.folders) if (folder.parent && ids.has(folder.parent) && !ids.has(folder.id)) { ids.add(folder.id); changed = true; } }
      update((current) => ({ ...current, folders: current.folders.map((folder) => ids.has(folder.id) ? { ...folder, archived: true } : folder) }));
      if (deleting.id === folder) setQuery({ folder: null });
      setDeleting(null); toast("Folder moved to Deleted in this preview.");
    }}><Text variant="caption">Bookmarks are not permanently erased. Restore the folder from Deleted to bring back its contents.</Text></FormDialog> : null}
  </>;
}

export function BookmarkPage({ fixture, state, go, update, toast, bookmarkId = "bookmark-storybook" }: ScreenProps & { bookmarkId?: string }) {
  const bookmark = fixture.bookmarks.find((item) => item.id === bookmarkId);
  const [editing, setEditing] = useState(state === "edit");
  const [title, setTitle] = useState(bookmark?.title ?? "");
  const [note, setNote] = useState(bookmark?.note ?? "");
  const [folder, setFolder] = useState(bookmark?.folder ?? "");
  if (state === "loading") return <Loading label="Loading bookmark details" />;
  if (state === "error") return <LibraryError />;
  if (state === "not-found" || !bookmark) return <Empty title="This bookmark is unavailable" text="Return to your private library to choose another bookmark." action={<Button onClick={() => go("/keeper/bookmarks")}><ArrowLeft /> Back to library</Button>} />;
  const save = () => { update((current) => ({ ...current, bookmarks: current.bookmarks.map((item) => item.id === bookmark.id ? { ...item, title, note, folder: folder || null } : item) })); setEditing(false); toast("Bookmark updated in this preview."); };
  return <>
    <PageHeader title={bookmark.title} description={`Private bookmark · ${bookmark.source}`} actions={<Button onClick={() => setEditing(!editing)}>{editing ? "Preview" : "Edit bookmark"}</Button>} />
    <StateNotice state={state} />
    <Grid columns="main-side" gap="lg">
      <Stack gap="lg"><Card><CardContent><Stack gap="md">{editing ? <><Field label="Your title"><Input value={title} onChange={(event) => setTitle(event.target.value)} /></Field><Field label="Folder"><Select value={folder} onValueChange={setFolder} options={[{ value: "", label: "Unsorted" }, ...fixture.folders.filter((item) => !item.archived).map((item) => ({ value: item.id, label: item.name }))]} /></Field><Field label="Note"><Textarea rows={5} value={note} onChange={(event) => setNote(event.target.value)} /></Field><Button onClick={save}><Save /> Save changes</Button></> : <><Text variant="muted">{bookmark.note}</Text><Stack direction="row" gap="xs" wrap><Badge>{folderName(fixture, bookmark.folder)}</Badge></Stack><div><Text variant="label">Original URL</Text><Text variant="mono" wrap="anywhere">{bookmark.url}</Text></div><Button variant="outline" size="sm" onClick={() => toast("External links are disabled in this particle.", "info")}><ExternalLink /> Open original</Button></>}</Stack></CardContent></Card><Card><CardContent><Text as="h3" variant="heading">Intentional duplicates stay separate</Text><Text variant="caption" className="mt-2">A bookmark belongs to its folder and has its own note. The same URL elsewhere is not merged or silently replaced.</Text></CardContent></Card></Stack>
      <Stack gap="lg"><KeeperLinkMetadata resolvedTitle="Storybook documentation" description="Component workshop and interaction testing." siteName="storybook.js.org" finalUrl={bookmark.url} state={state === "metadata-error" ? "failed" : "ready"} stateLabel={state === "metadata-error" ? "Metadata unavailable" : "Metadata ready"} fetchedAt="Yesterday, 16:20" healthLabel="Link reachable" healthTone="success" /><Card><CardContent><Button variant="outlineWarning" onClick={() => toast("Mock only — the bookmark was not archived.", "info")}>Archive bookmark</Button><Text variant="caption" className="mt-2">Archiving here does not automatically remove a bookmark from Chrome.</Text></CardContent></Card></Stack>
    </Grid>
  </>;
}


function BookmarkEditor({ fixture, id, close, update, toast }: { fixture: ScreenProps["fixture"]; id: string; close: () => void; update: ScreenProps["update"]; toast: ScreenProps["toast"] }) {
  const bookmark = fixture.bookmarks.find((item) => item.id === id)!;
  const [title, setTitle] = useState(bookmark.title); const [url, setUrl] = useState(bookmark.url);
  const [note, setNote] = useState(bookmark.note); const [folder, setFolder] = useState(bookmark.folder ?? "");
  return <FormDialog open onOpenChange={(open) => !open && close()} title="Edit bookmark" submitLabel="Save changes" onSubmit={() => {
    update((current) => ({ ...current, bookmarks: current.bookmarks.map((item) => item.id === id ? { ...item, title, url, note, folder: folder || null } : item) }));
    close(); toast("Bookmark updated in this preview.");
  }}>
    <Field label="Title"><Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
    <Field label="URL"><Input type="url" value={url} onChange={(event) => setUrl(event.target.value)} /></Field>
    <Field label="Note"><Textarea rows={4} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
    <Field label="Folder"><Select value={folder} onValueChange={setFolder} searchable options={[{ value: "", label: "Unsorted" }, ...fixture.folders.filter((item) => !item.archived).map((item) => ({ value: item.id, label: item.name }))]} /></Field>
  </FormDialog>;
}

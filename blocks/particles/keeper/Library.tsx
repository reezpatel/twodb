import { ArrowLeft, ExternalLink, FolderPlus, Plus, Save } from "lucide-react";
import { Fragment, useState } from "react";
import { Badge, Button, Card, CardContent, Field, Grid, Input, KeeperFolderTree, KeeperLinkMetadata, KeeperLinkRow, PageHeader, Select, Stack, Text, Textarea, type KeeperFolderNode } from "../../src";
import { folderName, type ScreenProps } from "./types";
import { Empty, Loading, LibraryError, StateNotice } from "./show";

function tree(fixture: ScreenProps["fixture"]): KeeperFolderNode[] {
  const make = (parent: string | null): KeeperFolderNode[] => fixture.folders.filter((folder) => folder.parent === parent && !folder.archived).map((folder) => ({ folder: { id: folder.id, name: folder.name, parentId: folder.parent }, children: make(folder.id), count: fixture.bookmarks.filter((bookmark) => !bookmark.archived && bookmark.folder === folder.id).length }));
  return make(null);
}

export function BookmarksPage({ fixture, state, query, go, openDialog }: ScreenProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [showTree, setShowTree] = useState(false);
  if (state === "loading") return <Loading label="Loading your private library" />;
  if (state === "error") return <LibraryError />;
  const folder = query.get("folder");
  const text = query.get("q") ?? "";
  const tag = query.get("tag") ?? "";
  const source = query.get("source") ?? "all";
  const sort = query.get("sort") ?? "created";
  let rows = fixture.bookmarks.filter((bookmark) => !bookmark.archived && (folder === null || bookmark.folder === (folder === "" ? null : folder)) && (!tag || bookmark.tags.includes(tag)) && (source === "all" || bookmark.source === source) && `${bookmark.title} ${bookmark.url} ${bookmark.note} ${bookmark.tags.join(" ")}`.toLowerCase().includes(text.toLowerCase()));
  if (state === "empty") rows = [];
  rows.sort((a, b) => sort === "title" ? a.title.localeCompare(b.title) : sort === "url" ? a.url.localeCompare(b.url) : b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  const setQuery = (next: Record<string, string | null>) => { const q = new URLSearchParams(query); Object.entries(next).forEach(([key, value]) => value === null ? q.delete(key) : q.set(key, value)); go(`/keeper/bookmarks?${q}`); };
  return <>
    <PageHeader title="Your private library" description="Nested folders, intentional duplicates, personal notes and tags. Every bookmark is its own row." actions={<Button onClick={() => openDialog("quick-add")}><Plus /> Add bookmark</Button>} />
    <StateNotice state={state} />
    <Grid columns="main-side" gap="lg" className="mt-4 [&>aside]:order-first md:[&>aside]:order-none">
      <Stack gap="md">
        <Card><CardContent><Stack gap="sm"><Input aria-label="Search bookmarks" value={text} onChange={(event) => setQuery({ q: event.target.value || null })} placeholder="Search titles, links, notes, tags…" /><div className="grid gap-2 sm:grid-cols-3"><Select aria-label="Source" value={source} onValueChange={(value) => setQuery({ source: value })} options={[{ value: "all", label: "Every source" }, { value: "manual", label: "Manual" }, { value: "chrome", label: "Chrome" }, { value: "import", label: "Imported" }]} /><Select aria-label="Tag" value={tag} onValueChange={(value) => setQuery({ tag: value || null })} options={[{ value: "", label: "All tags" }, ...["design", "reference", "read-later", "tools"].map((value) => ({ value, label: value }))]} /><Select aria-label="Sort bookmarks" value={sort} onValueChange={(value) => setQuery({ sort: value })} options={[{ value: "created", label: "Newest" }, { value: "title", label: "Title" }, { value: "url", label: "URL" }]} /></div></Stack></CardContent></Card>
        <div className="flex flex-wrap items-center justify-between gap-2"><Text variant="caption">{rows.length} bookmarks{folder ? ` in ${folderName(fixture, folder)}` : ""}</Text><Button size="sm" variant="outline" className="md:hidden" onClick={() => setShowTree(!showTree)}><FolderPlus /> Folders</Button>{selected.length ? <Button size="sm" variant="outline" onClick={() => openDialog("bulk-move")}>Move {selected.length} selected</Button> : null}</div>
        {rows.length ? <Card><CardContent className="p-1"><ul className="divide-y divide-outline">{rows.map((bookmark) => <Fragment key={bookmark.id}><KeeperLinkRow title={bookmark.title} url={bookmark.url} note={bookmark.note} selection={{ label: `Select ${bookmark.title}`, checked: selected.includes(bookmark.id), onCheckedChange: (checked) => setSelected((old) => checked ? [...old, bookmark.id] : old.filter((id) => id !== bookmark.id)) }} tags={bookmark.tags.map((name) => ({ id: name, label: name }))} badges={<><Badge size="sm">{bookmark.source}</Badge>{bookmark.health === "dead" ? <Badge size="sm" tone="danger">Needs attention</Badge> : null}</>} onOpen={() => go(`/keeper/bookmarks/${bookmark.id}`)} /></Fragment>)}</ul></CardContent></Card> : <Empty title={text || folder || tag ? "No matching bookmarks" : "Your library is ready"} text="Save a link, or choose another folder or filter. Duplicates are intentionally kept separate." action={<Button onClick={() => openDialog("quick-add")}><Plus /> Add bookmark</Button>} />}
      </Stack>
      <aside className={showTree ? "block" : "hidden md:block"}><Card className="self-start md:sticky md:top-0"><CardContent className="p-3"><KeeperFolderTree nodes={tree(fixture)} selected={folder} onSelect={(id) => setQuery({ folder: id })} onNewFolder={(parent) => openDialog(parent ? `folder:${parent}` : "folder")} allCount={fixture.bookmarks.filter((bookmark) => !bookmark.archived).length} unsortedCount={fixture.bookmarks.filter((bookmark) => !bookmark.archived && !bookmark.folder).length} /></CardContent></Card></aside>
    </Grid>
  </>;
}

export function BookmarkPage({ fixture, state, go, update, toast }: ScreenProps) {
  const bookmark = fixture.bookmarks.find((item) => item.id === "bookmark-storybook")!;
  const [editing, setEditing] = useState(state === "edit");
  const [title, setTitle] = useState(bookmark.title);
  const [note, setNote] = useState(bookmark.note);
  const [folder, setFolder] = useState(bookmark.folder ?? "");
  if (state === "loading") return <Loading label="Loading bookmark details" />;
  if (state === "error") return <LibraryError />;
  if (state === "not-found") return <Empty title="This bookmark is unavailable" text="Return to your private library to choose another bookmark." action={<Button onClick={() => go("/keeper/bookmarks")}><ArrowLeft /> Back to library</Button>} />;
  const save = () => { update((current) => ({ ...current, bookmarks: current.bookmarks.map((item) => item.id === bookmark.id ? { ...item, title, note, folder: folder || null } : item) })); setEditing(false); toast("Bookmark updated in this preview."); };
  return <>
    <PageHeader title={bookmark.title} description={`Private bookmark · ${bookmark.source}`} actions={<><Button variant="outline" onClick={() => go("/keeper/bookmarks")}><ArrowLeft /> Back to library</Button><Button onClick={() => setEditing(!editing)}>{editing ? "Preview" : "Edit bookmark"}</Button></>} />
    <StateNotice state={state} />
    <Grid columns="main-side" gap="lg">
      <Stack gap="lg"><Card><CardContent><Stack gap="md">{editing ? <><Field label="Your title"><Input value={title} onChange={(event) => setTitle(event.target.value)} /></Field><Field label="Folder"><Select value={folder} onValueChange={setFolder} options={[{ value: "", label: "Unsorted" }, ...fixture.folders.filter((item) => !item.archived).map((item) => ({ value: item.id, label: item.name }))]} /></Field><Field label="Note"><Textarea rows={5} value={note} onChange={(event) => setNote(event.target.value)} /></Field><Button onClick={save}><Save /> Save changes</Button></> : <><Text variant="muted">{bookmark.note}</Text><Stack direction="row" gap="xs" wrap><Badge>{folderName(fixture, bookmark.folder)}</Badge>{bookmark.tags.map((tag) => <Badge key={tag} shape="pill">{tag}</Badge>)}</Stack><div><Text variant="label">Original URL</Text><Text variant="mono" wrap="anywhere">{bookmark.url}</Text></div><Button variant="outline" size="sm" onClick={() => toast("External links are disabled in this particle.", "info")}><ExternalLink /> Open original</Button></>}</Stack></CardContent></Card><Card><CardContent><Text as="h3" variant="heading">Intentional duplicates stay separate</Text><Text variant="caption" className="mt-2">A bookmark belongs to its folder and has its own note. The same URL elsewhere is not merged or silently replaced.</Text></CardContent></Card></Stack>
      <Stack gap="lg"><KeeperLinkMetadata resolvedTitle="Storybook documentation" description="Component workshop and interaction testing." siteName="storybook.js.org" finalUrl={bookmark.url} state={state === "metadata-error" ? "failed" : "ready"} stateLabel={state === "metadata-error" ? "Metadata unavailable" : "Metadata ready"} fetchedAt="Yesterday, 16:20" healthLabel="Link reachable" healthTone="success" onRefresh={() => toast("Mock only — no network request was made.", "info")} refreshError={state === "metadata-error" ? "The remote site did not respond. Your saved bookmark is unchanged." : undefined} /><Card><CardContent><Button variant="outlineWarning" onClick={() => toast("Mock only — the bookmark was not archived.", "info")}>Archive bookmark</Button><Text variant="caption" className="mt-2">Archiving here does not automatically remove a bookmark from Chrome.</Text></CardContent></Card></Stack>
    </Grid>
  </>;
}


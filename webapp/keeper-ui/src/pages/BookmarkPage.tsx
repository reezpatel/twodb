import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Breadcrumb, Button, Card, CardContent, Field, Grid, Input, KeeperLinkMetadata, Page, PageHeader, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { Archive, ArrowLeft, Copy, ExternalLink, FolderInput, Save } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { checkedNote, checkedTags, checkedTitle, checkedUrl, displayTitle, fetchLabel, flattenFolders, folderPath, folderTree, fullTime, healthLabel, sourceLabel } from "../domain.ts";
import { useBookmark, useLibrary, useRefresh } from "../hooks.ts";
import type { BookmarkId, BookmarkPatch, FolderId } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";
import { useAsset } from "../parts/useAsset.ts";
import { TagsField } from "../parts/TagsField.tsx";

export function BookmarkPage() {
  const id = useParams().bookmarkId as BookmarkId | undefined;
  const result = useBookmark(id);
  const library = useLibrary();
  const { data, demo } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [tags, setTags] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const bookmark = result.data?.bookmark ?? library.data?.bookmarks.find((b) => b.id === id);
  const image = useAsset(id ? { Bookmark: { id } } : null, bookmark?.has_image === true);
  if ((result.error || library.error) && !bookmark) return <ProblemPage error={result.error ?? library.error} retry={() => { void result.refetch(); void library.refetch(); }} />;
  if (!bookmark || !id) return <Page width="narrow"><Text role="status" variant="muted">Loading bookmark details…</Text></Page>;
  const ownTags = result.data?.tags.map((tag) => tag.name) ?? (library.data ? library.data.links.filter((link) => link.bookmark_id === id).map((link) => library.data!.tags.find((tag) => tag.id === link.tag_id)?.name).filter((name): name is string => !!name) : []);
  const values = { title: title ?? bookmark.title, url: url ?? bookmark.url, note: note ?? bookmark.note, folder: folder ?? bookmark.folder_id ?? "", tags: tags ?? ownTags };
  const path = library.data ? folderPath(bookmark.folder_id, library.data.folders) : [];
  const folderOptions = library.data ? [{ value: "", label: "Unsorted" }, ...flattenFolders(folderTree(library.data.folders)).map(({ folder: f, depth }) => ({ value: f.id as string, label: `${"— ".repeat(Math.min(depth, 8))}${f.name}`, text: f.name }))] : [{ value: values.folder, label: "Current folder" }];
  const save = async () => {
    setError(""); const patch: BookmarkPatch = {};
    try {
      if (values.title !== bookmark.title) patch.title = checkedTitle(values.title);
      if (values.note !== bookmark.note) patch.note = checkedNote(values.note);
      if (values.url !== bookmark.url) patch.url = checkedUrl(values.url);
      if (values.folder !== (bookmark.folder_id ?? "")) patch.folder_id = (values.folder || null) as FolderId | null;
      if (values.tags.join("\n") !== ownTags.join("\n")) patch.tags = checkedTags(values.tags);
      if (!Object.keys(patch).length) { setEditing(false); return; }
    } catch (cause) { setError(messageOf(cause)); return; }
    setBusy(true);
    try { await data.saveBookmark(id, patch); await refresh(); toast(demo ? "Changes saved in the labelled demo." : "Bookmark changes saved. Metadata state is independent."); setEditing(false); setTitle(null); setUrl(null); setNote(null); setFolder(null); setTags(null); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const archive = async () => {
    setBusy(true); setError("");
    try { await data.archiveBookmark(id, !bookmark.archived); await refresh(); toast(bookmark.archived ? "Bookmark restored." : "Bookmark archived. Chrome is not changed implicitly; recover it from Deleted."); if (bookmark.archived) navigate("/bookmarks"); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(bookmark.url); toast("Original URL copied."); } catch { setError("The browser did not allow clipboard access. Select and copy the URL instead."); } };
  const requestRefresh = async () => { setRefreshing(true); setRefreshError(""); try { const state = await data.refresh({ Bookmark: { id } }); toast(`Refresh accepted: ${state.state}. Completion arrives with later data.`); await refresh(); } catch (cause) { setRefreshError(messageOf(cause)); } finally { setRefreshing(false); } };
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      <Breadcrumb items={[{ label: "Bookmarks", href: "/keeper/bookmarks", onOpen: () => navigate("/bookmarks") }, ...path.map((f) => ({ label: f.name, href: `/keeper/bookmarks?folder=${f.id}`, onOpen: () => navigate(`/bookmarks?folder=${f.id}`) })), { label: displayTitle(bookmark) }]} />
      <PageHeader className="mt-3" title={displayTitle(bookmark)} description={`Private bookmark · ${sourceLabel(bookmark.source)}${bookmark.archived ? " · archived" : ""}`} actions={<><Button variant="outline" onClick={() => navigate("/bookmarks")}><ArrowLeft /> Back to library</Button>{!editing ? <Button onClick={() => setEditing(true)}>Edit bookmark</Button> : null}</>} />
      {error ? <Alert tone="danger" className="mb-4" title="The requested change was not saved">{error}</Alert> : null}
      {bookmark.deletion_origin === "chrome" && bookmark.archived ? <Alert tone="warning" className="mb-4" title="Browser-originated deletion">Restoring may emit a Chrome create/restore operation. This is separate from ordinary manual archive.</Alert> : null}
      <Grid columns="split" gap="lg" align="start">
        <Stack gap="md">
          <Card><CardContent className="p-5"><Stack gap="md">
            {editing ? <>
              <Field label="Original URL" hint="Normalization is for the server cache, never bookmark identity"><Input type="url" value={values.url} onChange={(e) => setUrl(e.target.value)} /></Field>
              <Field label="Your title"><Input value={values.title} onChange={(e) => setTitle(e.target.value)} /></Field>
              <Field label="Private note"><Textarea rows={7} value={values.note} onChange={(e) => setNote(e.target.value)} /></Field>
              <Field label="Folder"><Select value={values.folder} onValueChange={setFolder} searchable options={folderOptions} /></Field>
              <TagsField value={values.tags} onChange={setTags} suggestions={library.data?.tags.map((tag) => tag.name)} />
              <Stack direction="row" gap="sm" justify="end"><Button variant="ghost" disabled={busy} onClick={() => { setEditing(false); setTitle(null); setUrl(null); setNote(null); setFolder(null); setTags(null); setError(""); }}>Cancel</Button><Button loading={busy} onClick={() => void save()}><Save /> Save changes</Button></Stack>
            </> : <>
              <div><Text variant="label">Your title</Text><Text as="div" variant="title" wrap="anywhere" className="mt-1">{bookmark.title || "No title override"}</Text></div>
              <div><Text variant="label">Original URL</Text><Text as="div" variant="mono" wrap="anywhere" className="mt-1 leading-5">{bookmark.url}</Text><Stack direction="row" gap="xs" className="mt-2"><Button variant="outline" size="sm" onClick={() => window.open(bookmark.url, "_blank", "noopener,noreferrer")}><ExternalLink /> Open original</Button><Button variant="ghost" size="sm" onClick={() => void copy()}><Copy /> Copy URL</Button></Stack></div>
              <div><Text variant="label">Private note</Text><Text as="div" className="mt-1 whitespace-pre-wrap leading-6">{bookmark.note || "No note"}</Text></div>
              <div><Text variant="label">Folder</Text><Text className="mt-1 inline-flex items-center gap-2"><FolderInput className="size-4 text-ink-muted" />{path.map((f) => f.name).join(" / ") || "Unsorted"}</Text></div>
              <div><Text variant="label">Private tags</Text><Stack direction="row" gap="xs" wrap className="mt-2">{ownTags.length ? ownTags.map((tag) => <Badge key={tag} size="sm" shape="pill">{tag}</Badge>) : <Text variant="muted">No tags</Text>}</Stack></div>
            </>}
          </Stack></CardContent></Card>
          <Card><CardContent><Button variant={bookmark.archived ? "secondary" : "outlineWarning"} loading={busy} onClick={() => void archive()}><Archive /> {bookmark.archived ? "Restore bookmark" : "Archive bookmark"}</Button><Text variant="caption" className="mt-2">Archiving here does not automatically remove the bookmark from Chrome.</Text></CardContent></Card>
        </Stack>
        <Stack gap="md">
          <KeeperLinkMetadata resolvedTitle={bookmark.resolved_title} description={bookmark.resolved_description} siteName={bookmark.site_name} finalUrl={bookmark.final_url} state={bookmark.fetch_state} stateLabel={fetchLabel(bookmark.fetch_state)} fetchedAt={fullTime(bookmark.fetched_at)} healthLabel={healthLabel(bookmark.health_state)} healthTone={bookmark.health_state === "ok" ? "success" : bookmark.health_state === "dead" ? "danger" : "neutral"} imageUrl={image.url} imageAlt={bookmark.resolved_title ? `Preview for ${bookmark.resolved_title}` : "Link preview"} onRefresh={() => void requestRefresh()} refreshing={refreshing} refreshError={refreshError} />
          <Card><CardContent><Text variant="heading">Library history</Text><dl className="mt-3 grid gap-2 text-sm"><div className="flex justify-between gap-3"><dt className="text-ink-muted">Saved</dt><dd>{fullTime(bookmark.created_at)}</dd></div><div className="flex justify-between gap-3"><dt className="text-ink-muted">Original added date</dt><dd>{fullTime(bookmark.added_at)}</dd></div><div className="flex justify-between gap-3"><dt className="text-ink-muted">Source</dt><dd>{sourceLabel(bookmark.source)}</dd></div><div className="flex justify-between gap-3"><dt className="text-ink-muted">State</dt><dd>{bookmark.archived ? "Archived" : "Active"}</dd></div></dl></CardContent></Card>
        </Stack>
      </Grid>
    </Page>
  );
}

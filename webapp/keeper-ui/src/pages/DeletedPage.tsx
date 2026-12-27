import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Button, Card, CardContent, Field, FormDialog, Input, Page, PageHeader, Select, Stack, Text } from "@twodb/blocks";
import { Archive, Bookmark, Folder, History, RotateCcw, Search, SquareStack } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useKeeper } from "../context.tsx";
import { relativeTime } from "../domain.ts";
import { useDeleted, useLibrary, useRefresh } from "../hooks.ts";
import type { FolderId, RecoveryItem } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";

export function DeletedPage() {
  const deleted = useDeleted();
  const library = useLibrary();
  const { data } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [text, setText] = useState("");
  const [kind, setKind] = useState("all");
  const [origin, setOrigin] = useState("all");
  const [restoring, setRestoring] = useState<RecoveryItem | null>(null);
  const [destination, setDestination] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const items = useMemo(() => (deleted.data ?? []).filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (origin !== "all" && item.deletion_origin !== origin) return false;
    return `${item.title} ${item.detail} ${item.original_location}`.toLocaleLowerCase().includes(text.trim().toLocaleLowerCase());
  }), [deleted.data, kind, origin, text]);
  if (deleted.error && !deleted.data) return <ProblemPage error={deleted.error} retry={() => void deleted.refetch()} />;
  const restore = async () => {
    if (!restoring) return;
    if (restoring.kind === "bookmark" && !restoring.location_valid && destination === "original") { setError("Choose Unsorted or an active destination folder."); return; }
    setBusy(true); setError("");
    try {
      const folder = restoring.kind === "bookmark" ? destination === "original" ? undefined : (destination || null) as FolderId | null : undefined;
      await data.restore(restoring, folder);
      await refresh(); toast(`${restoring.title} restored${restoring.deletion_origin === "chrome" ? "; any browser reconciliation remains separate" : ""}.`); setRestoring(null); setDestination("");
    } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  return (
    <Page width="wide" padding="lg" className="mx-auto">
      <PageHeader title="Deleted & archived" description="One recovery surface for private bookmarks/folders and visible boards/pins. Permanent deletion is not part of v1." />
      <Stack gap="md">
        <Alert tone="info" icon title="Recovery keeps context">Original locations are used only while still valid. Otherwise choose Unsorted or a new folder. Browser-originated deletions remain tombstones, not a Chrome-visible Deleted folder.</Alert>
        <Card><CardContent className="grid gap-3 p-3 sm:grid-cols-[minmax(200px,1fr)_170px_170px]"><Input aria-label="Search Deleted" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search title, URL or location…" startIcon={<Search />} /><Select aria-label="Filter Deleted item kind" value={kind} onValueChange={setKind} options={[{ value: "all", label: "All item kinds" }, { value: "bookmark", label: "Bookmarks" }, { value: "folder", label: "Folders" }, { value: "pin", label: "Board pins" }, { value: "board", label: "Boards" }]} /><Select aria-label="Filter deletion origin" value={origin} onValueChange={setOrigin} options={[{ value: "all", label: "All origins" }, { value: "normal", label: "Keeper archive" }, { value: "chrome", label: "Chrome deletion" }]} /></CardContent></Card>
        <Stack direction="row" justify="between" align="center"><Text variant="caption">{items.length} recoverable {items.length === 1 ? "item" : "items"}</Text>{text || kind !== "all" || origin !== "all" ? <Button variant="link" size="sm" onClick={() => { setText(""); setKind("all"); setOrigin("all"); }}>Clear filters</Button> : <Text variant="tiny">No permanent purge</Text>}</Stack>
        {deleted.isPending ? <Text role="status" variant="muted">Loading recovery information…</Text> : items.length ? <ul aria-label="Recoverable items" className="grid gap-2">{items.map((item) => <li key={item.key}><Card><CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start"><span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-md border border-outline bg-paper text-ink-muted [&_svg]:size-5">{iconOf(item.kind)}</span><div className="min-w-0 flex-1 [overflow-wrap:anywhere]"><Stack direction="row" gap="xs" align="center" wrap><Text type="body-bold">{item.title}</Text><Badge size="sm">{item.kind}</Badge>{item.deletion_origin === "chrome" ? <Badge size="sm" tone="warning">Chrome deletion</Badge> : <Badge size="sm">Archived</Badge>}</Stack><Text variant="hint" className="mt-1 truncate" title={item.detail}>{item.detail}</Text><Stack direction="row" gap="sm" wrap className="mt-2"><Text variant="tiny">Original: {item.original_location}</Text><Text variant="tiny">{relativeTime(item.archived_at)}</Text>{!item.location_valid ? <Badge size="sm" tone="warning">New location required</Badge> : null}</Stack></div><Stack direction="row" gap="xs" wrap><Button variant="outline" size="sm" onClick={() => openItem(item, navigate)}>Details</Button><Button size="sm" onClick={() => { setRestoring(item); setDestination(item.location_valid ? "original" : ""); setError(""); }}><RotateCcw /> Restore</Button></Stack></CardContent></Card></li>)}</ul> : <Card><CardContent className="p-8 text-center"><History className="mx-auto mb-3 size-8 text-ink-muted" /><Text variant="heading">Nothing to recover in this view</Text><Text variant="caption" className="mt-2">Archived content stays here until restored. Clearing filters may reveal more items.</Text></CardContent></Card>}
      </Stack>
      {restoring ? <FormDialog open onOpenChange={(open) => !open && !busy && setRestoring(null)} title={`Restore ${restoring.kind}`} description={restoring.title} submitLabel="Restore" busy={busy} error={error} onSubmit={() => void restore()}>
        <Alert tone={restoring.location_valid ? "info" : "warning"} title={restoring.location_valid ? "Original location is available" : "Original location is no longer valid"}>{restoring.kind === "bookmark" ? "Choose where this private bookmark should return." : `Original location: ${restoring.original_location}. Subtree and board access checks remain authoritative.`}</Alert>
        {restoring.kind === "bookmark" ? <Field label="Restore destination"><Select value={destination} onValueChange={setDestination} options={[...(restoring.location_valid ? [{ value: "original", label: `Original · ${restoring.original_location}` }] : []), { value: "", label: "Unsorted" }, ...(library.data?.folders ?? []).filter((f) => !f.archived).map((f) => ({ value: f.id as string, label: f.name }))]} searchable /></Field> : null}
        {restoring.deletion_origin === "chrome" ? <Text variant="caption">This restores Keeper content. Browser reconciliation creates its own checked operation; success here does not claim Chrome has already applied it.</Text> : null}
      </FormDialog> : null}
    </Page>
  );
}
function iconOf(kind: RecoveryItem["kind"]) { return kind === "bookmark" ? <Bookmark /> : kind === "folder" ? <Folder /> : kind === "board" ? <SquareStack /> : <Archive />; }
function openItem(item: RecoveryItem, navigate: ReturnType<typeof useNavigate>) {
  if (item.kind === "bookmark" && item.bookmark) navigate(`/bookmarks/${item.bookmark.id}`);
  else if (item.kind === "board" && item.board) navigate(`/boards/${item.board.board.id}`);
  else if (item.kind === "pin" && item.pin) navigate(`/boards/${item.board_id}/pins/${item.pin.id}`);
  else navigate(item.folder ? `/bookmarks?folder=${item.folder.id}` : "/bookmarks");
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Button, DataCell, DataRow, DataTable, FormDialog, TableCard, TableEmpty } from "@twodb/blocks";
import { RotateCcw, Trash2 } from "lucide-react";
import { useInkeep } from "../state/InkeepProvider";
import { usePageHeader } from "../shell/usePageHeader";

/** Deleted lifecycle lives in Console; the browser extension links here instead of implementing another manager. */
export function DeletedPage() {
  const { client } = useInkeep();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bookmarks, setBookmarks] = useState<Awaited<ReturnType<typeof client.listBookmarks>>>([]);
  const [folders, setFolders] = useState<Awaited<ReturnType<typeof client.listBookmarkFolders>>>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmation, setConfirmation] = useState<"selected" | "all" | null>(null);
  const [busy, setBusy] = useState(false);
  usePageHeader({ title: "Deleted bookmarks", subtitle: "Restore items to your workspace, or permanently remove them." });
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [allFolders, allBookmarks] = await Promise.all([client.listBookmarkFolders(), client.listBookmarks()]);
      const deleted = allFolders.find((folder) => folder.systemKind === "deleted");
      const ids = new Set(deleted ? [deleted.id] : []);
      for (let grew = true; grew;) {
        grew = false;
        for (const folder of allFolders) if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) { ids.add(folder.id); grew = true; }
      }
      setFolders(allFolders.filter((folder) => ids.has(folder.id) && folder.id !== deleted?.id));
      setBookmarks(allBookmarks.filter((bookmark) => bookmark.folderId && ids.has(bookmark.folderId)));
      setSelected(new Set()); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setLoading(false); }
  }, [client]);
  useEffect(() => { void reload(); }, [reload]);
  const rows = useMemo(() => [
    ...folders.map((folder) => ({ id: folder.id, kind: "folder" as const, title: folder.name, url: null, createdAt: folder.createdAt })),
    ...bookmarks.map((bookmark) => ({ id: bookmark.id, kind: "bookmark" as const, title: bookmark.title || bookmark.url, url: bookmark.url, createdAt: bookmark.createdAt })),
  ], [folders, bookmarks]);
  const ids = (kind: "bookmark" | "folder") => rows.filter((row) => row.kind === kind && selected.has(row.id)).map((row) => row.id);
  const restore = async () => {
    setBusy(true); setError("");
    try { await client.restoreDeleted({ bookmarkIds: ids("bookmark"), folderIds: ids("folder") }); await reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const purge = async (all: boolean) => {
    setBusy(true); setError("");
    try { await client.purgeDeleted(all ? undefined : { bookmarkIds: ids("bookmark"), folderIds: ids("folder") }); setConfirmation(null); await reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  return <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-6">
    <Alert tone="info">Deleted items are removed from every synced browser and are never synced back. Restore returns them to their original folder where possible.</Alert>
    {error && <Alert tone="danger">{error}</Alert>}
    <div className="flex flex-wrap gap-2"><Button disabled={!selected.size || busy} onClick={() => void restore()}><RotateCcw />Restore selected</Button><Button variant="outline" disabled={!selected.size || busy} onClick={() => setConfirmation("selected")}><Trash2 />Delete selected forever</Button><Button variant="danger" disabled={!rows.length || busy} onClick={() => setConfirmation("all")}>Empty Deleted</Button></div>
    <TableCard>{loading && !rows.length ? <TableEmpty>Loading deleted items…</TableEmpty> : rows.length ? <DataTable minWidth="sm" columns={["", "Title", "Type", "Created"]}>{rows.map((row) => <DataRow key={`${row.kind}:${row.id}`} selected={selected.has(row.id)}><DataCell cellWidth="icon"><input type="checkbox" aria-label={`Select ${row.title}`} checked={selected.has(row.id)} onChange={() => setSelected((current) => { const next = new Set(current); if (next.has(row.id)) next.delete(row.id); else next.add(row.id); return next; })} /></DataCell><DataCell tone="strong" truncate="md"><span title={row.url ?? row.title}>{row.title}</span></DataCell><DataCell tone="muted">{row.kind === "folder" ? "Folder and contents" : "Bookmark"}</DataCell><DataCell tone="muted">{new Date(row.createdAt).toLocaleDateString()}</DataCell></DataRow>)}</DataTable> : <TableEmpty>Deleted is empty.</TableEmpty>}</TableCard>
    <FormDialog open={confirmation !== null} onOpenChange={(open) => { if (!busy && !open) setConfirmation(null); }} title={confirmation === "all" ? "Empty Deleted permanently?" : "Delete selected items permanently?"} description={confirmation === "all" ? `All ${rows.length} listed items and their contents will be permanently removed from this workspace.` : `${selected.size} selected items will be permanently removed. Browsers remove their matching copies on a later reconciliation.`} submitLabel="Delete permanently" busy={busy} onSubmit={() => void purge(confirmation === "all")}><Alert tone="warning">This cannot be undone.</Alert></FormDialog>
  </div>;
}

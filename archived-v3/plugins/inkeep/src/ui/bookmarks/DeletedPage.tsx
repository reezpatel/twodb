import { Button } from "@twodb/blocks";
import { ArrowLeft } from "lucide-react";
import { InkeepConsoleDeletedScreen, type InkeepConsoleDeletedItem, type InkeepConsolePurgeConfirmation } from "@twodb/blocks";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useInkeep } from "../state/InkeepProvider";
import { usePageHeader } from "../shell/usePageHeader";

/** Deleted lifecycle adapter: selection and restore/purge mutations remain host-RPC driven. */
export function DeletedPage() {
  const { client, setView } = useInkeep();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bookmarks, setBookmarks] = useState<Awaited<ReturnType<typeof client.listBookmarks>>>([]);
  const [folders, setFolders] = useState<Awaited<ReturnType<typeof client.listBookmarkFolders>>>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmation, setConfirmation] = useState<InkeepConsolePurgeConfirmation>(null);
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
        for (const folder of allFolders) {
          if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
            ids.add(folder.id);
            grew = true;
          }
        }
      }
      setFolders(allFolders.filter((folder) => ids.has(folder.id) && folder.id !== deleted?.id));
      setBookmarks(allBookmarks.filter((bookmark) => bookmark.folderId && ids.has(bookmark.folderId)));
      setSelected(new Set());
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const rows = useMemo<InkeepConsoleDeletedItem[]>(
    () => [
      ...folders.map((folder) => ({
        id: folder.id,
        kind: "folder" as const,
        title: folder.name,
        url: null,
        createdAt: folder.createdAt,
        createdLabel: new Date(folder.createdAt).toLocaleDateString(),
      })),
      ...bookmarks.map((bookmark) => ({
        id: bookmark.id,
        kind: "bookmark" as const,
        title: bookmark.title || bookmark.url,
        url: bookmark.url,
        createdAt: bookmark.createdAt,
        createdLabel: new Date(bookmark.createdAt).toLocaleDateString(),
      })),
    ],
    [folders, bookmarks],
  );
  const selectedIds = useMemo(() => rows.filter((row) => selected.has(row.id)).map((row) => row.id), [rows, selected]);
  const ids = (kind: "bookmark" | "folder") => rows.filter((row) => row.kind === kind && selected.has(row.id)).map((row) => row.id);

  const restore = async () => {
    setBusy(true);
    setError("");
    try {
      await client.restoreDeleted({ bookmarkIds: ids("bookmark"), folderIds: ids("folder") });
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const purge = async (all: boolean) => {
    setBusy(true);
    setError("");
    try {
      await client.purgeDeleted(all ? undefined : { bookmarkIds: ids("bookmark"), folderIds: ids("folder") });
      setConfirmation(null);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (item: InkeepConsoleDeletedItem, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(item.id);
      else next.delete(item.id);
      return next;
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-6 pt-4">
        <Button variant="ghost" size="sm" onClick={() => setView({ kind: "settings" })}>
          <ArrowLeft /> Back to Settings
        </Button>
      </div>
      <InkeepConsoleDeletedScreen
        items={rows}
        selectedIds={selectedIds}
        loading={loading}
        error={error}
        busy={busy}
        onToggle={toggle}
        onToggleAll={(checked) => setSelected(checked ? new Set(rows.map((row) => row.id)) : new Set())}
        confirmation={confirmation}
        onRestoreSelected={() => void restore()}
        onRequestPurge={setConfirmation}
        onPurgeOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
        onConfirmPurge={() => void purge(confirmation === "all")}
      />
    </div>
  );
}

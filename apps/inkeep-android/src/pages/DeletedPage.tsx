import { Button, Card, CardContent, EmptyState, PageToolbar } from "@twodb/blocks";
import { Link2, RotateCcw, Trash2 } from "lucide-react";
import { BackButton } from "../partials/BackButton";
import { useApp } from "../state/AppProvider";
import { useBookmarks } from "../hooks/useBookmarks";

export function DeletedPage() {
  const { back, toast } = useApp();
  const { deletedBookmarks, deletedFolders, restore, purge } = useBookmarks();
  const ids = { bookmarkIds: deletedBookmarks.map((b) => b.id), folderIds: deletedFolders.map((f) => f.id) };
  const empty = deletedBookmarks.length === 0 && deletedFolders.length === 0;

  return (
    <div className="flex h-full flex-col">
      <PageToolbar title="Deleted" leading={<BackButton onClick={back} />} />
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto px-4 pb-24">
        {empty ? <EmptyState title="Nothing in Deleted" description="Deleted bookmarks and folders appear here until you purge them." /> : null}
        {deletedFolders.map((f) => (
          <DeletedRow key={f.id} title={f.name} subtitle="Folder" onRestore={() => void restore({ folderIds: [f.id] })} onPurge={() => void purge({ folderIds: [f.id] })} />
        ))}
        {deletedBookmarks.map((b) => (
          <DeletedRow key={b.id} title={b.title ?? b.url} subtitle={b.url} onRestore={() => void restore({ bookmarkIds: [b.id] })} onPurge={() => void purge({ bookmarkIds: [b.id] })} />
        ))}
        {!empty ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => void restore(ids).catch(() => toast("Could not restore", "error"))}>
              <RotateCcw /> Restore all
            </Button>
            <Button variant="outlineDanger" size="sm" onClick={() => { if (window.confirm("Permanently delete everything in Deleted? This cannot be undone.")) void purge({}).catch(() => toast("Could not purge", "error")); }}>
              <Trash2 /> Empty Deleted
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DeletedRow({ title, subtitle, onRestore, onPurge }: { title: string; subtitle: string; onRestore: () => void; onPurge: () => void }) {
  return (
    <Card>
      <CardContent className="flex items-center gap-3 p-3">
        <Link2 className="size-4 shrink-0 text-ink-muted" />
        <div className="min-w-0 flex-1">
          <div className="line-clamp-1 text-sm font-medium text-ink">{title}</div>
          <div className="line-clamp-1 text-xs text-ink-muted">{subtitle}</div>
        </div>
        <Button variant="ghost" size="iconSm" aria-label="Restore" onClick={onRestore}>
          <RotateCcw />
        </Button>
        <Button variant="ghost" size="iconSm" aria-label="Delete permanently" onClick={onPurge}>
          <Trash2 />
        </Button>
      </CardContent>
    </Card>
  );
}


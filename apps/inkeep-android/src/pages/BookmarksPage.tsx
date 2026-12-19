import { useMemo, useState } from "react";
import { Button, Card, CardContent, Chip, EmptyState, FormDialog, Input, Picker, PickerTrigger, Text } from "@twodb/blocks";
import { FolderPlus, Link2, Pencil, Trash2 } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useApp } from "../state/AppProvider";
import { useBookmarks } from "../hooks/useBookmarks";
import { RenameDialog } from "../partials/RenameDialog";
import type { Bookmark, BookmarkFolder } from "../lib/types";

type Filter = { kind: "all" } | { kind: "unfiled" } | { kind: "folder"; id: string; name: string };

export function BookmarksPage({ adding, onAddingChange }: { adding: boolean; onAddingChange: (open: boolean) => void }) {
  const { navigate, toast } = useApp();
  const { folders, bookmarks, loading, error, refresh, createFolder, createBookmark } = useBookmarks();
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);
  const [bmUrl, setBmUrl] = useState("");
  const [bmTitle, setBmTitle] = useState("");
  const [bmFolder, setBmFolder] = useState<string | null>(null);

  const visible = useMemo(() => {
    if (filter.kind === "all") return bookmarks;
    if (filter.kind === "unfiled") return bookmarks.filter((b) => !b.folderId || !folders.some((f) => f.id === b.folderId));
    const ids = new Set([filter.id, ...descendants(folders, filter.id).map((f) => f.id)]);
    return bookmarks.filter((b) => b.folderId && ids.has(b.folderId));
  }, [bookmarks, folders, filter]);

  const openLink = async (b: Bookmark) => {
    try {
      await openUrl(b.url);
    } catch {
      toast("No browser could open that link", "error");
    }
  };

  const submitFolder = () => {
    const name = folderName.trim();
    if (!name) {
      setFolderError("Give the folder a name");
      return;
    }
    const parent = filter.kind === "folder" ? filter.id : null;
    createFolder(name, parent);
    setFolderName("");
    setFolderError(null);
    setAddingFolder(false);
  };

  const submitBookmark = () => {
    const url = bmUrl.trim();
    if (!/^https?:\/\/\S+$/.test(url)) return;
    createBookmark(url, bmTitle.trim() || null, bmFolder);
    setBmUrl("");
    setBmTitle("");
    setBmFolder(null);
    onAddingChange(false);
    toast("Bookmark saved", "success");
  };

  const folderOptions = folders.map((f) => ({ id: f.id, label: `${indent(folders, f)}${f.name}` }));

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
        <Chip selected={filter.kind === "all"} onClick={() => setFilter({ kind: "all" })}>
          All
        </Chip>
        <Chip selected={filter.kind === "unfiled"} onClick={() => setFilter({ kind: "unfiled" })}>
          Unfiled
        </Chip>
        {folders.map((f) => (
          <Chip key={f.id} selected={filter.kind === "folder" && filter.id === f.id} onClick={() => setFilter({ kind: "folder", id: f.id, name: f.name })}>
            {f.name}
          </Chip>
        ))}
        <Chip icon={<FolderPlus />} onClick={() => setAddingFolder(true)}>
          New folder
        </Chip>
        <Chip icon={<Trash2 />} onClick={() => navigate({ kind: "bookmarks", folderId: "deleted" })}>
          Deleted
        </Chip>
      </div>
      <div className="relative flex flex-1 flex-col gap-2 px-4 pb-28">
        {error ? (
          <EmptyState
            title="Could not load bookmarks"
            description={error}
            action={
              <Button variant="secondary" size="sm" onClick={() => void refresh()}>
                Retry
              </Button>
            }
          />
        ) : null}
        {loading && bookmarks.length === 0 && !error ? (
          <div className="flex flex-col gap-2 pt-1">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-14 animate-pulse rounded-md bg-stone" />
            ))}
          </div>
        ) : null}
        {!loading && bookmarks.length === 0 && !error ? (
          <EmptyState
            title="No bookmarks yet"
            description="Bookmarks you save here sync with the Inkeep browser extension."
            action={
              <Button size="sm" onClick={() => onAddingChange(true)}>
                Add a bookmark
              </Button>
            }
          />
        ) : null}
        {!loading && visible.length === 0 && bookmarks.length > 0 ? <EmptyState size="sm" title="Nothing here" /> : null}
        {visible.map((b) => (
          <BookmarkRow key={b.id} bookmark={b} folderName={folders.find((f) => f.id === b.folderId)?.name} onOpen={() => void openLink(b)} />
        ))}
      </div>

      <FormDialog open={addingFolder} onOpenChange={setAddingFolder} title="New folder" submitLabel="Create" onSubmit={submitFolder} error={folderError}>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Name</span>
          <Input value={folderName} onChange={(e) => setFolderName(e.target.value)} autoFocus />
        </label>
        {filter.kind === "folder" ? <Text variant="hint">Created inside “{filter.name}”.</Text> : null}
      </FormDialog>

      <FormDialog
        open={adding}
        onOpenChange={onAddingChange}
        title="Add a bookmark"
        submitLabel="Save"
        submitDisabled={!/^https?:\/\/\S+$/.test(bmUrl.trim())}
        onSubmit={submitBookmark}
      >
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">URL</span>
            <Input
              value={bmUrl}
              onChange={(e) => setBmUrl(e.target.value)}
              placeholder="https://"
              autoCapitalize="none"
              autoCorrect="off"
              inputMode="url"
              autoFocus
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Title (optional)</span>
            <Input value={bmTitle} onChange={(e) => setBmTitle(e.target.value)} />
          </label>
          <div className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Folder</span>
            <Picker
              value={bmFolder}
              onChange={setBmFolder}
              options={folderOptions}
              clearLabel="Top level"
              trigger={
                <PickerTrigger title={folderOptions.find((o) => o.id === bmFolder)?.label ?? "Top level"}>
                  <span className="truncate">{folderOptions.find((o) => o.id === bmFolder)?.label ?? "Top level"}</span>
                </PickerTrigger>
              }
            />
          </div>
        </div>
      </FormDialog>
    </div>
  );
}

function BookmarkRow({ bookmark, folderName, onOpen }: { bookmark: Bookmark; folderName?: string; onOpen: () => void }) {
  const { updateBookmark, deleteBookmark } = useBookmarks();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(bookmark.title ?? "");
  return (
    <>
      <Card className="cursor-pointer active:bg-stone" onClick={onOpen}>
        <CardContent className="flex items-center gap-3 p-3">
          <Link2 className="size-4 shrink-0 text-ink-muted" />
          <div className="min-w-0 flex-1">
            <Text weight="medium" truncate>
              {bookmark.title ?? hostname(bookmark.url)}
            </Text>
            <Text variant="hint" truncate>
              {hostname(bookmark.url)}
              {folderName ? ` · ${folderName}` : ""}
            </Text>
          </div>
          <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <Button
              variant="ghost"
              size="iconSm"
              aria-label="Edit title"
              onClick={() => {
                setTitle(bookmark.title ?? "");
                setEditing(true);
              }}
            >
              <Pencil />
            </Button>
            <Button variant="ghost" size="iconSm" aria-label="Delete bookmark" onClick={() => void deleteBookmark(bookmark.id)}>
              <Trash2 />
            </Button>
          </div>
        </CardContent>
      </Card>
      <RenameDialog
        open={editing}
        title="Bookmark title"
        initial={title}
        label="Title"
        onOpenChange={(o) => !o && setEditing(false)}
        onSubmit={async (v) => updateBookmark(bookmark.id, { title: v || null })}
      />
    </>
  );
}

const descendants = (folders: BookmarkFolder[], id: string): BookmarkFolder[] => {
  const out: BookmarkFolder[] = [];
  const walk = (parent: string) => {
    for (const f of folders.filter((x) => x.parentId === parent)) {
      out.push(f);
      walk(f.id);
    }
  };
  walk(id);
  return out;
};

const indent = (folders: BookmarkFolder[], f: BookmarkFolder) => {
  let depth = 0;
  for (let p = f.parentId; p; p = folders.find((x) => x.id === p)?.parentId ?? null) depth++;
  return "　".repeat(depth);
};

const hostname = (s: string) => {
  try {
    return new URL(s).hostname;
  } catch {
    return s;
  }
};

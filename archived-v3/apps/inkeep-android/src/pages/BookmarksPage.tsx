import { useMemo, useState } from "react";
import { FormDialog, InkeepBookmarkMobileList, Input, MenuButton, Picker, PickerTrigger } from "@twodb/blocks";
import { Trash2 } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useApp } from "../state/AppProvider";
import { useBookmarks, type LocalBookmark, type LocalFolder } from "../hooks/useBookmarks";
import { RenameDialog } from "../partials/RenameDialog";

/** URL-backed mobile directory: immediate-child folders and bookmarks in one flat row list. */
export function BookmarksPage({ folderId, adding, onAddingChange }: { folderId?: string; adding: boolean; onAddingChange: (open: boolean) => void }) {
  const { navigate, toast } = useApp();
  const state = useBookmarks();
  const { folders, bookmarks } = state;
  const [addingFolder, setAddingFolder] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<LocalFolder | null>(null);
  const [editing, setEditing] = useState<LocalBookmark | null>(null);
  const [bmUrl, setBmUrl] = useState("");
  const [bmTitle, setBmTitle] = useState("");
  const [bmFolder, setBmFolder] = useState<string | null>(null);
  const visibleFolders = folders.filter((folder) => folder.parentId === (folderId ?? null));
  const visibleBookmarks = bookmarks.filter((bookmark) => (bookmark.folderId ?? null) === (folderId ?? null));
  const folderOptions = folders.map((folder) => ({ id: folder.id, label: `${indent(folders, folder)}${folder.name}` }));
  const breadcrumb = useMemo(() => {
    const path: LocalFolder[] = [];
    const visited = new Set<string>();
    for (let id = folderId; id && !visited.has(id);) {
      visited.add(id);
      const folder = folders.find((candidate) => candidate.id === id);
      if (!folder) break;
      path.unshift(folder);
      id = folder.parentId ?? undefined;
    }
    return [
      { label: "Bookmarks", onClick: () => navigate({ kind: "bookmarks" }) },
      ...path.map((folder, index) => ({
        label: folder.name,
        ...(index < path.length - 1 ? { onClick: () => navigate({ kind: "bookmarks", folderId: folder.id }) } : {}),
      })),
    ];
  }, [folderId, folders, navigate]);

  const openLink = async (url: string) => {
    try {
      await openUrl(url);
    } catch {
      toast("No browser could open that link", "error");
    }
  };
  const submitFolder = () => {
    const name = folderName.trim();
    if (!name) return setFolderError("Give the folder a name");
    state.createFolder(name, folderId ?? null);
    setFolderName("");
    setFolderError(null);
    setAddingFolder(false);
  };
  const submitBookmark = () => {
    const url = bmUrl.trim();
    if (!/^https?:\/\/\S+$/.test(url)) return;
    state.createBookmark(url, bmTitle.trim() || null, bmFolder);
    setBmUrl("");
    setBmTitle("");
    onAddingChange(false);
    toast("Bookmark saved", "success");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <InkeepBookmarkMobileList
        folders={visibleFolders.map((folder) => ({ id: folder.id, name: folder.name, count: folder.bookmarkCount }))}
        bookmarks={visibleBookmarks.map((bookmark) => ({ ...toRow(bookmark), folderId: bookmark.folderId }))}
        loading={state.loading}
        error={state.error}
        breadcrumb={breadcrumb}
        onOpenFolder={(id) => navigate({ kind: "bookmarks", folderId: id })}
        onOpenBookmark={(_, url) => void openLink(url)}
        onAddFolder={() => setAddingFolder(true)}
        trailing={
          <MenuButton
            aria-label="Bookmark options"
            items={[{ label: "Deleted bookmarks", icon: <Trash2 />, onSelect: () => navigate({ kind: "bookmarks", folderId: "deleted" }) }]}
          />
        }
        onRenameFolder={(id) => setRenaming(folders.find((folder) => folder.id === id) ?? null)}
        onDeleteFolder={(id) => {
          state.deleteFolder(id);
          if (folderId === id) navigate({ kind: "bookmarks" });
        }}
        onEditBookmark={(id) => setEditing(bookmarks.find((bookmark) => bookmark.id === id) ?? null)}
        onDeleteBookmark={state.deleteBookmark}
        onAddBookmark={() => {
          setBmFolder(folderId ?? null);
          onAddingChange(true);
        }}
      />

      <FormDialog open={addingFolder} onOpenChange={setAddingFolder} title="New folder" submitLabel="Create" onSubmit={submitFolder} error={folderError}>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Name</span>
          <Input value={folderName} onChange={(event) => setFolderName(event.target.value)} autoFocus />
        </label>
      </FormDialog>
      <RenameDialog
        open={Boolean(renaming)}
        title="Folder name"
        initial={renaming?.name ?? ""}
        onOpenChange={(open) => !open && setRenaming(null)}
        onSubmit={async (name) => {
          if (renaming) state.renameFolder(renaming.id, name);
        }}
      />
      <RenameDialog
        open={Boolean(editing)}
        title="Bookmark title"
        label="Title"
        initial={editing?.title ?? ""}
        onOpenChange={(open) => !open && setEditing(null)}
        onSubmit={async (title) => {
          if (editing) state.updateBookmark(editing.id, { title: title || null });
        }}
      />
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
              onChange={(event) => setBmUrl(event.target.value)}
              placeholder="https://"
              autoCapitalize="none"
              autoCorrect="off"
              inputMode="url"
              autoFocus
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Title (optional)</span>
            <Input value={bmTitle} onChange={(event) => setBmTitle(event.target.value)} />
          </label>
          <div className="flex flex-col gap-1 text-sm">
            <span className="text-ink-muted">Folder</span>
            <Picker
              value={bmFolder}
              onChange={setBmFolder}
              options={folderOptions}
              clearLabel="Top level"
              trigger={
                <PickerTrigger title={folderOptions.find((option) => option.id === bmFolder)?.label ?? "Top level"}>
                  <span className="truncate">{folderOptions.find((option) => option.id === bmFolder)?.label ?? "Top level"}</span>
                </PickerTrigger>
              }
            />
          </div>
        </div>
      </FormDialog>
    </div>
  );
}

function toRow(bookmark: LocalBookmark) {
  return {
    id: bookmark.id,
    title: bookmark.title ?? hostname(bookmark.url),
    url: bookmark.url,
    hostLabel: hostname(bookmark.url),
    description: bookmark.description,
  };
}

const indent = (folders: LocalFolder[], folder: LocalFolder) => {
  let depth = 0;
  const visited = new Set<string>();
  for (let parent = folder.parentId; parent && !visited.has(parent); parent = folders.find((candidate) => candidate.id === parent)?.parentId ?? null) {
    visited.add(parent);
    depth++;
  }
  return "　".repeat(depth);
};

const hostname = (value: string) => {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return value;
  }
};

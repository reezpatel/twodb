import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileImage, Folder, FolderOpen, Loader2, Trash2, Upload } from "lucide-react";
import {
  Alert,
  Breadcrumbs,
  Button,
  DRIVE_KIND_LABEL,
  DriveFileGrid,
  DriveFileList,
  DriveRecentFiles,
  DriveToolbar,
  EmptyState,
  Page,
  PageHeader,
  Stack,
  Text,
  driveFileKind,
  formatFileSize,
  type DriveEntry,
  type DriveViewMode,
} from "@twodb/blocks";
import { thumbnailUrl, type EntryDto, type FileContentDto } from "../lib/drive-client";
import { useDrive } from "../hooks/useDrive";
import { useEntryActions, useSearchRecent } from "../hooks/useEntryActions";

const TYPE_OPTIONS = [
  { value: "all", label: "View all" },
  { value: "Document", label: "Documents" },
  { value: "Spreadsheet", label: "Spreadsheets" },
  { value: "PDF", label: "PDFs" },
  { value: "Image", label: "Images" },
];

/** Grid thumbnails fetch the whole image over the RPC channel — only worth it below this size. */
const THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;

/** Image thumbnails over the RPC channel (no cookie-authed file URL exists for plugin UIs). */
function Thumbnail({ storageId, path, alt }: { storageId: string; path: string; alt: string }) {
  const { client } = useDrive();
  const [content, setContent] = useState<FileContentDto | null>(null);
  useEffect(() => {
    let cancelled = false;
    client
      .downloadFile(storageId, path)
      .then((c) => !cancelled && setContent(c))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, storageId, path]);
  return content ? (
    <img src={thumbnailUrl(content)} alt={alt} className="h-12 w-12 rounded object-cover" loading="lazy" />
  ) : (
    <FileImage className="size-8 text-warning" aria-hidden />
  );
}

/** The main explorer scene — breadcrumbs, type tabs, search, list/grid views, recent files, uploads, per-row actions. */
export function FilesScene() {
  const { activeStorage, activeStorageId, path, entries, entriesLoading, entriesError, openFolder, navigateTo, refreshEntries } = useDrive();
  const { busy, upload, mkdir, rename, trash, share, download } = useEntryActions();
  const { query, setQuery, results, searching, recent } = useSearchRecent();
  const [typeTab, setTypeTab] = useState("all");
  const [view, setView] = useState<DriveViewMode>("list");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const fileInput = useRef<HTMLInputElement>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 4000);
  }, []);

  const searchActive = query.trim().length >= 2;
  const rows: EntryDto[] = useMemo(() => {
    const source = searchActive ? results : entries;
    return source.filter((entry) => {
      if (entry.type === "file" && typeTab !== "all" && DRIVE_KIND_LABEL[driveFileKind(entry)] !== typeTab) return false;
      if (searchActive && !entry.path.toLowerCase().includes(query.trim().toLowerCase())) return false;
      return true;
    });
  }, [entries, results, typeTab, query, searchActive]);

  const selectedEntries = useMemo(() => rows.filter((r) => selected.has(r.id)), [rows, selected]);
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const crumbs = activeStorage ? [activeStorage.name, ...(path ? path.split("/") : [])] : [];

  const onUpload = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      await upload(files);
      notify(`Uploaded ${files.length} file(s)`);
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  if (!activeStorageId || !activeStorage) {
    return (
      <EmptyState
        size="fill"
        icon={<FolderOpen />}
        title="No virtual storage selected"
        description="Your Console-managed storage is being prepared. It will appear here automatically."
      />
    );
  }

  const asEntry = (id: string) => rows.find((r) => r.id === id);
  const open = (e: DriveEntry) => openFolder(e.path);
  const byId = (e: DriveEntry) => asEntry(e.id)!;

  return (
    <Stack fill>
      <Page>
        <PageHeader
          eyebrow={<Breadcrumbs root="Files" items={crumbs.map((label, i) => ({ label, onClick: () => (i === 0 ? openFolder("") : navigateTo(i)) }))} />}
          title={crumbs[crumbs.length - 1]}
          actions={
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const name = window.prompt("Folder name");
                  if (name?.trim()) void mkdir(path ? `${path}/${name.trim()}` : name.trim());
                }}
              >
                <Folder /> New folder
              </Button>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => void onUpload(e.target.files)} />
              <Button size="sm" onClick={() => fileInput.current?.click()} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <Upload />} Upload
              </Button>
            </>
          }
        />
        {toast ? (
          <Text variant="caption" role="status" className="mb-3">
            {toast}
          </Text>
        ) : null}
        {entriesError ? (
          <Alert tone="danger" className="mb-3">
            {entriesError}
          </Alert>
        ) : null}

        {path === "" && recent.length > 0 && !searchActive ? <DriveRecentFiles entries={recent} /> : null}

        <DriveToolbar
          typeOptions={TYPE_OPTIONS}
          type={typeTab}
          onTypeChange={setTypeTab}
          query={query}
          onQueryChange={setQuery}
          searching={searching}
          viewMode={view}
          onViewModeChange={setView}
        />

        {view === "list" ? (
          <DriveFileList
            entries={rows}
            selectedIds={selected}
            onToggle={toggle}
            onOpen={open}
            onDownload={(e) => void download(byId(e))}
            onRename={(e) => {
              const newName = window.prompt("New name", e.name);
              if (newName?.trim()) void rename(e.path, newName.trim());
            }}
            onShare={(e) =>
              void share(e.path).then((s) => {
                void navigator.clipboard?.writeText(s.url).catch(() => undefined);
                notify(`Share link copied: ${s.url}`);
              })
            }
            onDelete={(e) => {
              if (window.confirm(`Delete "${e.name}"?`)) void trash([e.path]);
            }}
            loading={entriesLoading}
            emptyText={entries.length === 0 ? "Empty folder — upload a file or create one with an app." : "No files match these filters."}
            footer={
              <>
                <span>
                  {selected.size} of {rows.length} row(s) selected.
                </span>
                <span>{activeStorage.name}</span>
              </>
            }
          />
        ) : (
          <DriveFileGrid
            entries={rows}
            selectedIds={selected}
            onToggle={toggle}
            onOpen={open}
            loading={entriesLoading}
            renderPreview={(e) =>
              e.previewType === "image" && e.size <= THUMBNAIL_MAX_BYTES ? <Thumbnail storageId={activeStorageId} path={e.path} alt={e.name} /> : undefined
            }
          />
        )}

        {selectedEntries.length > 0 ? (
          <Stack direction="row" gap="sm" align="center">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (window.confirm(`Delete ${selectedEntries.length} item(s)?`)) {
                  void trash(selectedEntries.map((e) => e.path));
                  setSelected(new Set());
                }
              }}
            >
              <Trash2 /> Delete {selectedEntries.length} selected
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              Clear selection
            </Button>
          </Stack>
        ) : null}
      </Page>
      <Stack direction="row" justify="between" align="center" divider="top" inset="bar">
        <Text variant="caption">
          {activeStorage.usage.files} files · {activeStorage.usage.folders} folders · {formatFileSize(activeStorage.usage.used)} used
        </Text>
        <Button variant="ghost" size="sm" onClick={() => void refreshEntries()}>
          Refresh
        </Button>
      </Stack>
    </Stack>
  );
}

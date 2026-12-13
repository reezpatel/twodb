import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { PageHeader } from "../ui/page-header/page-header";
import { Breadcrumbs } from "../ui/breadcrumbs/breadcrumbs";
import { Button } from "../design-elements/atoms/button/button";
import { DriveFileGrid } from "./drive-file-grid";
import { DriveFileList } from "./drive-file-list";
import { DriveRecentFiles } from "./drive-recent-files";
import type { DriveView } from "./drive-types";
import { Sidebar, type SidebarSectionData } from "../compounds/sidebar";
import { Database, FolderOpen, HardDrive, Settings as SettingsIcon, Star, Trash2 } from "lucide-react";
import { formatFileSize } from "../../lib/format";
import { DriveToolbar, type DriveViewMode } from "./drive-toolbar";
import { DriveAccessKeysCard, DriveBackendCard, DriveBackendDialog, DriveDefaultStorageCard, DriveOverridesCard, DriveStorageDialog } from "./drive-settings";
import type { DriveBackend, DriveEntry } from "./drive-types";

const meta = { title: "Blocks/Business/Drive", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const now = Date.now();
const entries: DriveEntry[] = [
  { id: "1", path: "docs", name: "docs", type: "folder", size: 0, updatedAt: new Date(now - 3600e3).toISOString() },
  { id: "2", path: "report.pdf", name: "report.pdf", type: "file", size: 2_400_000, updatedAt: new Date(now - 86400e3).toISOString(), previewType: "pdf" },
  { id: "3", path: "budget.xlsx", name: "budget.xlsx", type: "file", size: 52_000, updatedAt: new Date(now - 600e3).toISOString() },
  { id: "4", path: "photo.png", name: "photo.png", type: "file", size: 800_000, updatedAt: new Date(now - 5 * 86400e3).toISOString(), previewType: "image" },
];
const backends: DriveBackend[] = [
  {
    id: "b1",
    name: "minio-main",
    type: "s3",
    enabled: true,
    summary: "twodb · http://localhost:9000",
    storages: [
      { id: "s1", name: "personal", isDefault: true, used: 5_000_000, files: 12, folders: 3 },
      { id: "s2", name: "shared", isDefault: false, used: 120_000 },
    ],
  },
  { id: "b2", name: "local", type: "local", enabled: false, summary: "/var/lib/twodb/drive", storages: [] },
];

const driveSections: SidebarSectionData[] = backends.map((backend) => ({
  id: backend.id,
  label: backend.name,
  icon: backend.type === "s3" ? <Database className="size-3.5" /> : <HardDrive className="size-3.5" />,
  items: backend.storages.map((storage) => ({
    id: storage.id,
    label: storage.name,
    icon: <FolderOpen />,
    active: storage.id === "s1",
    trailing: (
      <span className="flex items-center gap-1 text-[10px] text-ink-muted">
        {storage.isDefault ? <Star className="size-3 fill-warning text-warning" /> : null}
        {formatFileSize(storage.used)}
      </span>
    ),
  })),
  empty: "No virtual storages",
}));

export const Explorer: Story = {
  render: () => {
    const [view, setView] = React.useState<DriveView>("files");
    const [mode, setMode] = React.useState<DriveViewMode>("list");
    const [type, setType] = React.useState("all");
    const [q, setQ] = React.useState("");
    const [sel, setSel] = React.useState<Set<string>>(new Set());
    const toggle = (id: string) =>
      setSel((s) => {
        const n = new Set(s);
        n.has(id) ? n.delete(id) : n.add(id);
        return n;
      });
    return (
      <div className="flex h-[640px]">
        <Sidebar
          title="Storage"
          sections={driveSections}
          activeId={view === "files" ? "s1" : view}
          onSelect={(item) => setView(item.id === "trash" || item.id === "settings" ? item.id : "files")}
          footerItems={[
            { id: "trash", label: "Trash", icon: <Trash2 /> },
            { id: "settings", label: "Settings", icon: <SettingsIcon /> },
          ]}
        />
        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          <PageHeader
            eyebrow={
              <Breadcrumbs
                root="Files"
                items={[
                  { label: "personal", onClick: () => {} },
                  { label: "docs", onClick: () => {} },
                ]}
              />
            }
            title="docs"
            actions={
              <>
                <Button variant="secondary" size="sm">
                  New folder
                </Button>
                <Button size="sm">Upload</Button>
              </>
            }
          />
          <DriveRecentFiles entries={entries.slice(1, 3)} />
          <DriveToolbar
            typeOptions={[
              { value: "all", label: "View all" },
              { value: "Document", label: "Documents" },
              { value: "PDF", label: "PDFs" },
            ]}
            type={type}
            onTypeChange={setType}
            query={q}
            onQueryChange={setQ}
            viewMode={mode}
            onViewModeChange={setMode}
          />
          {mode === "list" ? (
            <DriveFileList
              entries={entries}
              selectedIds={sel}
              onToggle={toggle}
              onOpen={() => {}}
              onDownload={() => {}}
              onRename={() => {}}
              onShare={() => {}}
              onDelete={() => {}}
              footer={
                <>
                  <span>
                    {sel.size} of {entries.length} selected.
                  </span>
                  <span>personal</span>
                </>
              }
            />
          ) : (
            <DriveFileGrid entries={entries} selectedIds={sel} onToggle={toggle} onOpen={() => {}} />
          )}
        </main>
      </div>
    );
  },
};

export const Trash: Story = {
  render: () => (
    <div className="p-6">
      <DriveFileList mode="trash" entries={entries} selectedIds={new Set(["2"])} onToggle={() => {}} onRestore={() => {}} onDelete={() => {}} />
    </div>
  ),
};

export const EmptyList: Story = {
  render: () => (
    <div className="p-6">
      <DriveFileList entries={[]} selectedIds={new Set()} onToggle={() => {}} emptyText="Empty folder — upload a file or create one with an app." />
    </div>
  ),
};

export const Settings: Story = {
  render: () => {
    const [b, setB] = React.useState(false);
    const [s, setS] = React.useState(false);
    const storages = backends.flatMap((x) => x.storages);
    return (
      <div className="max-w-3xl p-6">
        <PageHeader
          title="Storage settings"
          description="Backends hold bytes; virtual storages are the browsable drives carved out of them."
          actions={
            <>
              <Button variant="secondary" size="sm" onClick={() => setS(true)}>
                Virtual storage
              </Button>
              <Button size="sm" onClick={() => setB(true)}>
                Backend
              </Button>
            </>
          }
        />
        <DriveDefaultStorageCard storages={storages} defaultStorage={storages[0]} onChange={() => {}} />
        <DriveOverridesCard overrides={[{ id: "o1", appId: "twomail", virtualStorageId: "s2" }]} storages={storages} onSet={() => {}} />
        <div className="mb-6 grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3">
          {backends.map((x) => (
            <DriveBackendCard key={x.id} backend={x} onTest={() => {}} onRemove={() => {}} onRemoveStorage={() => {}} />
          ))}
        </div>
        <DriveAccessKeysCard
          storageName="personal"
          endpointHint="/apps/twodrive/s3/s1/…"
          keys={[{ id: "k1", accessKeyId: "AKIA123", label: "rclone", lastUsedAt: null }]}
          onCreate={async () => ({ accessKeyId: "AKIA999", secretAccessKey: "secret" })}
          onRevoke={() => {}}
        />
        <DriveBackendDialog open={b} onOpenChange={setB} onSubmit={async () => true} />
        <DriveStorageDialog open={s} onOpenChange={setS} backends={backends} onSubmit={async () => true} />
      </div>
    );
  },
};

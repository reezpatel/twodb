import { Database, FolderOpen, HardDrive, Settings, Star, Trash2 } from "lucide-react";
import { Button, Sidebar, type SidebarItem, type SidebarSectionData } from "@twodb/blocks";
import { useDrive } from "../hooks/useDrive";
import { formatFileSize } from "../lib/drive-client";

/** Drive navigation composed from backend data: virtual storages, usage metadata, and utility views. */
export function DriveSidebar() {
  const { backends, storages, activeStorageId, openStorage, selectView, view, treeLoading, treeError } = useDrive();
  const sections: SidebarSectionData[] = backends.map((backend) => ({
    id: backend.id,
    label: (
      <>
        <span className="truncate">{backend.name}</span>
        {!backend.enabled ? <span className="normal-case text-destructive">(disabled)</span> : null}
      </>
    ),
    icon: backend.type === "s3" ? <Database aria-hidden className="text-ion" /> : <HardDrive aria-hidden className="text-info" />,
    items: storages
      .filter((storage) => storage.backendId === backend.id)
      .map((storage): SidebarItem => ({
        id: storage.id,
        label: storage.name,
        description: `${storage.usage.files} files · ${storage.usage.folders} folders`,
        icon: <FolderOpen aria-hidden className="text-ion" />,
        variant: "detailed",
        active: view === "files" && activeStorageId === storage.id,
        badge: (
          <span
            className="inline-flex items-center gap-1.5"
            title={`${storage.usage.files} files · ${storage.usage.folders} folders · ${formatFileSize(storage.usage.used)} used`}
          >
            {storage.isDefault ? <Star aria-label="Default for app files" className="size-3 fill-warning text-warning" /> : null}
            <span>{formatFileSize(storage.usage.used)}</span>
          </span>
        ),
        onSelect: () => openStorage(storage.id),
      })),
    empty: "No virtual storages — create one in Settings.",
  }));

  return (
    <Sidebar
      title="Storage"
      sections={sections}
      loading={treeLoading}
      error={treeError}
      empty="No backends yet — add an S3 bucket or local path in Settings."
      activeId={view === "files" ? activeStorageId : view}
      footerItems={[
        { id: "trash", label: "Trash", icon: <Trash2 />, active: view === "trash", onSelect: () => selectView("trash") },
        { id: "settings", label: "Settings", icon: <Settings />, active: view === "settings", onSelect: () => selectView("settings") },
      ]}
      footer={
        <Button variant="secondary" size="sm" className="mx-1 mt-2" onClick={() => selectView("settings")}>
          <Settings /> Manage storage
        </Button>
      }
    />
  );
}

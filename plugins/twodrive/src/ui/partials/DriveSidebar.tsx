import { DriveSidebar as DriveSidebarView, type DriveBackend } from "@twodb/blocks";
import { useDrive } from "../hooks/useDrive";

/** Maps drive state onto the blocks sidebar (backends → virtual storages, plus trash/settings). */
export function DriveSidebar() {
  const { backends, storages, activeStorageId, openStorage, selectView, view, treeLoading, treeError } = useDrive();
  const groups: DriveBackend[] = backends.map((b) => ({
    id: b.id,
    name: b.name,
    type: b.type,
    enabled: b.enabled,
    storages: storages
      .filter((s) => s.backendId === b.id)
      .map((s) => ({ id: s.id, name: s.name, isDefault: s.isDefault, used: s.usage.used, files: s.usage.files, folders: s.usage.folders })),
  }));
  return <DriveSidebarView backends={groups} activeStorageId={activeStorageId} view={view} onOpenStorage={openStorage} onSelectView={selectView} loading={treeLoading} error={treeError} />;
}

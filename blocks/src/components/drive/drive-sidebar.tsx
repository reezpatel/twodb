import { Database, FolderOpen, HardDrive, Settings, Star, Trash2 } from "lucide-react";
import { cn } from "../../lib/utils";
import { formatFileSize } from "../../lib/format";
import { Button } from "../ui/button/button";
import { Text } from "../ui/text/text";
import type { DriveBackend } from "./drive-types";

export type DriveView = "files" | "trash" | "settings";

export interface DriveSidebarProps {
  backends: DriveBackend[];
  activeStorageId: string | null;
  view: DriveView;
  onOpenStorage: (id: string) => void;
  onSelectView: (view: DriveView) => void;
  loading?: boolean;
  error?: string | null;
  className?: string;
}

function NavRow({ active, icon, children, onClick }: { active: boolean; icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-active={active}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep",
        active ? "border-outline bg-stone font-medium" : "border-transparent",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

/** Drive navigation: backends as groups of virtual storages, then trash + settings. */
function DriveSidebar({ backends, activeStorageId, view, onOpenStorage, onSelectView, loading, error, className }: DriveSidebarProps) {
  return (
    <aside data-slot="drive-sidebar" className={cn("flex w-60 shrink-0 flex-col gap-2 overflow-y-auto border-r border-outline bg-paper p-3", className)}>
      <Text as="h3" variant="label" className="px-2">
        Storage
      </Text>
      {loading ? <Text variant="caption" className="px-2">Loading…</Text> : null}
      {error ? <Text variant="caption" className="px-2 text-destructive">{error}</Text> : null}
      {backends.map((b) => (
        <div key={b.id} className="flex flex-col gap-1">
          <div className="flex items-center gap-2 px-2 pt-1 text-[11px] font-medium text-ink-muted">
            {b.type === "s3" ? <Database aria-hidden className="size-[13px] shrink-0 text-ion" /> : <HardDrive aria-hidden className="size-[13px] shrink-0 text-info" />}
            <span className="truncate">{b.name}</span>
            {!b.enabled ? <span className="text-[10px] text-destructive">(disabled)</span> : null}
          </div>
          {b.storages.map((s) => (
            <NavRow
              key={s.id}
              active={view === "files" && activeStorageId === s.id}
              icon={<FolderOpen aria-hidden className="size-3.5 shrink-0 text-ion" />}
              onClick={() => onOpenStorage(s.id)}
            >
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {s.isDefault ? <Star aria-label="default for app files" className="size-[11px] shrink-0 fill-warning text-warning" /> : null}
              <span className="shrink-0 text-[10px] text-ink-muted">{formatFileSize(s.used)}</span>
            </NavRow>
          ))}
          {b.storages.length === 0 ? <Text variant="tiny" className="px-2 pb-1">No virtual storages — create one in Settings.</Text> : null}
        </div>
      ))}
      {!loading && backends.length === 0 ? <Text variant="caption" className="px-2">No backends yet — add an S3 bucket or local path in Settings.</Text> : null}
      <div className="mt-auto flex flex-col gap-1 pt-4">
        <NavRow active={view === "trash"} icon={<Trash2 aria-hidden className="size-3.5 shrink-0 text-ink-muted" />} onClick={() => onSelectView("trash")}>
          Trash
        </NavRow>
        <NavRow active={view === "settings"} icon={<Settings aria-hidden className="size-3.5 shrink-0 text-ink-muted" />} onClick={() => onSelectView("settings")}>
          Settings
        </NavRow>
        <Button variant="secondary" size="sm" className="mx-1 mt-2" onClick={() => onSelectView("settings")}>
          <Settings /> Manage storage
        </Button>
      </div>
    </aside>
  );
}

export { DriveSidebar };

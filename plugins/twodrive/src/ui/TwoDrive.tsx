import { useDrive } from "./hooks/useDrive";
import { DriveSidebar } from "./partials/DriveSidebar";
import { FilesScene } from "./partials/FilesScene";
import { TrashScene } from "./partials/TrashScene";
import { SettingsScene } from "./partials/SettingsScene";

/**
 * Holding component: renders the sidebar (backends → virtual storages tree,
 * plus trash/settings) and the active scene. Each scene gets its state from
 * useDrive; partials stay dumb.
 */
export function TwoDrive() {
  const { view } = useDrive();

  return (
    <div className="twodrive-plugin flex h-full min-h-0">
      <DriveSidebar />
      <div className="min-w-0 flex-1 overflow-hidden">
        {view === "files" && <FilesScene />}
        {view === "trash" && <TrashScene />}
        {view === "settings" && <SettingsScene />}
      </div>
    </div>
  );
}

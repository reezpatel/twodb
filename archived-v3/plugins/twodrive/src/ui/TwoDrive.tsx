import { AppShell, AppShellBody, AppShellMain } from "@twodb/blocks";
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
    <AppShell height="viewport">
      <AppShellBody>
        <DriveSidebar />
        <AppShellMain>
          {view === "files" && <FilesScene />}
          {view === "trash" && <TrashScene />}
          {view === "settings" && <SettingsScene />}
        </AppShellMain>
      </AppShellBody>
    </AppShell>
  );
}

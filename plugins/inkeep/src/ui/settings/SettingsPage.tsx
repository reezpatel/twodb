import { InkeepConsoleSettingsScreen } from "@twodb/blocks";
import { usePageHeader } from "../shell/usePageHeader";
import { useInkeep } from "../state/InkeepProvider";
import { useSettings } from "./hooks/useSettings";

/** Settings adapter: loads and saves the share-target default through the host client. */
export function SettingsPage() {
  const { boards, setView } = useInkeep();
  const state = useSettings();

  usePageHeader({ title: "Settings" });

  return (
    <InkeepConsoleSettingsScreen
      boards={boards}
      defaultBoardId={state.defaultBoardId}
      loading={state.loading}
      saving={state.saving}
      error={state.error}
      saved={state.saved}
      onDefaultBoardChange={state.setDefaultBoardId}
      onSave={(boardId) => void state.save(boardId)}
      onOpenDeleted={() => setView({ kind: "deleted" })}
    />
  );
}

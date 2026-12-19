import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Trash2 } from "lucide-react";
import { Select } from "../../design-elements/atoms/select/select";
import { Field } from "../../ui/field/field";
import type { InkeepConsoleBoard } from "./types";

export interface InkeepConsoleSettingsScreenProps {
  boards: InkeepConsoleBoard[];
  defaultBoardId: string | null;
  loading?: boolean;
  saving?: boolean;
  error?: string | null;
  saved?: boolean;
  onDefaultBoardChange: (boardId: string | null) => void;
  onSave: (boardId: string | null) => void;
  onOpenDeleted?: () => void;
}

/** Share-target settings. Loading, save errors and confirmation are supplied by the owner. */
function InkeepConsoleSettingsScreen({
  boards,
  defaultBoardId,
  loading,
  saving,
  error,
  saved,
  onDefaultBoardChange,
  onSave,
  onOpenDeleted,
}: InkeepConsoleSettingsScreenProps) {
  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <section className="flex flex-col gap-2 rounded-xl border border-outline bg-paper p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-ink">Share target</h2>
          <p className="text-xs text-ink-muted">Links shared to Inkeep from other apps are saved to this board.</p>
          {loading ? (
            <p className="text-sm text-ink-muted">Loading…</p>
          ) : (
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                onSave(defaultBoardId);
              }}
            >
              <Field label="Default board" htmlFor="inkeep-default-board">
                <Select
                  id="inkeep-default-board"
                  aria-label="Default board"
                  value={defaultBoardId ?? ""}
                  onValueChange={(value) => onDefaultBoardChange(value || null)}
                  disabled={saving}
                  options={[{ value: "", label: "First board (default)" }, ...boards.map((board) => ({ value: board.id, label: board.name }))]}
                />
              </Field>
              {boards.length === 0 ? (
                <p className="text-xs text-ink-muted">Create a board to choose a specific share target. Until then, shares wait for your first board.</p>
              ) : null}
              {error ? <Alert tone="danger">{error}</Alert> : null}
              {saved ? (
                <p role="status" className="text-sm text-ink-muted">
                  Saved.
                </p>
              ) : null}
              <div>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save"}
                </Button>
              </div>
            </form>
          )}
        </section>
        {onOpenDeleted ? (
          <button
            type="button"
            className="flex items-center gap-3 rounded-xl border border-outline bg-paper p-4 text-left transition-colors hover:bg-stone"
            onClick={onOpenDeleted}
          >
            <Trash2 className="size-4 shrink-0 text-ink-muted" strokeWidth={1.5} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-ink">Deleted bookmarks</span>
              <span className="mt-1 block text-xs text-ink-muted">Restore deleted bookmarks and folders, or permanently remove them.</span>
            </span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export { InkeepConsoleSettingsScreen };

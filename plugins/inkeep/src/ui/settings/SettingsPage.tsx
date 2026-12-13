import { Button, Select } from "@twodb/blocks";
import { usePageHeader } from "../shell/usePageHeader";
import { useInkeep } from "../state/InkeepProvider";
import { useSettings } from "./hooks/useSettings";

/** Settings page: pick the default board used by the share target. */
export function SettingsPage() {
  const { boards } = useInkeep();
  const state = useSettings();

  usePageHeader({ title: "Settings" });

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <section className="flex flex-col gap-2 rounded-xl border border-outline bg-paper p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-ink">Share target</h2>
          <p className="text-xs text-ink-muted">Links shared to Inkeep from other apps are saved to this board.</p>
          {state.loading ? (
            <p className="text-sm text-ink-muted">Loading…</p>
          ) : (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void state.save(state.defaultBoardId);
              }}
            >
              <Select 
                value={state.defaultBoardId ?? ""}
                onValueChange={(v) => state.setDefaultBoardId(v || null)}
                disabled={state.saving}
               options={[{ value: "", label: "First board (default)" }, ...boards.map((b) => ({ value: b.id, label: b.name }))]} />
              {state.error && <p className="text-sm text-destructive">{state.error}</p>}
              {state.saved && <p className="text-sm text-ink-muted">Saved.</p>}
              <div>
                <Button type="submit" disabled={state.saving}>
                  {state.saving ? "Saving…" : "Save"}
                </Button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}

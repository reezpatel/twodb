import { GitBranch, Plus, Play, Trash2 } from "lucide-react";
import type { Workflow } from "../lib/kinetic-client";

export function WorkflowList({
  workflows,
  loading,
  error,
  onCreate,
  onOpen,
  onExecutions,
  onDelete,
}: {
  workflows: Workflow[];
  loading: boolean;
  error: string | null;
  onCreate: () => void;
  onOpen: (w: Workflow) => void;
  onExecutions: (w: Workflow) => void;
  onDelete: (w: Workflow) => void;
}) {
  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <header className="border-b border-line bg-surface px-6 py-5">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-accent text-white">
              <GitBranch className="size-5" />
            </span>
            <div>
              <h1 className="text-xl font-semibold">Kinetic</h1>
              <p className="text-sm text-ink-muted">Workflow automation</p>
            </div>
          </div>
          <button className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white" onClick={onCreate}>
            <Plus className="size-4" />
            New workflow
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-6">
        {error && <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
        {loading ? (
          <p className="text-ink-muted">Loading workflows…</p>
        ) : workflows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line py-24 text-center">
            <GitBranch className="mx-auto mb-3 size-8 text-ink-muted" />
            <h2 className="font-medium">Automate your first workflow</h2>
            <p className="mt-1 text-sm text-ink-muted">Connect triggers, scripts, agents and tools.</p>
            <button className="mt-5 rounded-lg bg-accent px-4 py-2 text-sm text-white" onClick={onCreate}>
              Create workflow
            </button>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-stone/40 text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Workflow</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Version</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {workflows.map((w) => (
                  <tr key={w.id} className="border-b border-line last:border-0 hover:bg-stone/30">
                    <td className="cursor-pointer px-4 py-3" onClick={() => onOpen(w)}>
                      <div className="font-medium">{w.name}</div>
                      <div className="text-xs text-ink-muted">
                        {w.definition.nodes.length} nodes · {w.definition.nodes[0]?.config.kind} trigger
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-1 text-xs ${w.publishedVersion ? "bg-emerald-500/10 text-emerald-700" : "bg-stone text-ink-muted"}`}
                      >
                        {w.publishedVersion ? (w.enabled ? "Active" : "Disabled") : "Draft"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">v{w.draftVersion}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <button className="rounded-md p-2 hover:bg-stone" title="Latest execution" onClick={() => onExecutions(w)}>
                          <Play className="size-4" />
                        </button>
                        <button className="rounded-md p-2 text-destructive hover:bg-stone" onClick={() => onDelete(w)}>
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}

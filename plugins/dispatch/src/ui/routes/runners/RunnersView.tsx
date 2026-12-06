import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@twodb/blocks";
import type { Runner } from "../../lib/dispatch-client.js";
import { useSharedDispatch } from "../../lib/dispatch-context.js";
import { RunnersTable } from "./partials/RunnersTable.js";
import { RunnerExecDialog } from "./partials/RunnerExecDialog.js";

export interface RunnersViewProps {
  name?: string;
  onAddRunner?: () => void;
}

/** Connected machines, with direct exec and credential revocation. */
export function RunnersView({ name, onAddRunner }: RunnersViewProps) {
  const { runners } = useSharedDispatch();
  const shown = name ? runners.runners.filter((runner) => runner.name === name) : runners.runners;
  const [execFor, setExecFor] = useState<Runner | null>(null);

  return (
    <section className="dispatch-view" aria-labelledby="dispatch-runners-title">
      <div className="dispatch-view-heading">
        <div>
          <h2 id="dispatch-runners-title" className="dispatch-view-title">
            {name || "Runners"}
          </h2>
          <p className="dispatch-view-description">{name ? "One registered execution host." : "Machines available for commands and jobs."}</p>
        </div>
        {onAddRunner ? (
          <Button size="sm" variant="primary" onClick={onAddRunner}>
            <Plus className="size-3.5" /> Add runner
          </Button>
        ) : null}
      </div>
      {runners.error ? (
        <p className="dispatch-error" role="alert">
          {runners.error}
        </p>
      ) : null}
      {name && !shown.length ? (
        <div className="dispatch-empty-panel">No runner named “{name}” is registered in this workspace.</div>
      ) : (
        <RunnersTable runners={shown} busy={runners.busy} onExec={setExecFor} onDelete={(runner) => void runners.remove(runner.name)} />
      )}
      {execFor ? <RunnerExecDialog runner={execFor} onClose={() => setExecFor(null)} /> : null}
    </section>
  );
}

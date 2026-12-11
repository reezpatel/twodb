import { useState } from "react";
import { Plus } from "lucide-react";
import { Alert, Button, EmptyState, PageHeader } from "@twodb/blocks";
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
    <section aria-label="Runners">
      <PageHeader
        title={name || "Runners"}
        description={name ? "One registered execution host." : "Machines available for commands and jobs."}
        actions={
          onAddRunner ? (
            <Button size="sm" onClick={onAddRunner}>
              <Plus /> Add runner
            </Button>
          ) : null
        }
      />
      {runners.error ? <Alert tone="danger" className="mb-4">{runners.error}</Alert> : null}
      {name && !shown.length ? (
        <EmptyState title={`No runner named “${name}” is registered in this workspace.`} />
      ) : (
        <RunnersTable runners={shown} busy={runners.busy} onExec={setExecFor} onDelete={(runner) => void runners.remove(runner.name)} />
      )}
      {execFor ? <RunnerExecDialog runner={execFor} onClose={() => setExecFor(null)} /> : null}
    </section>
  );
}

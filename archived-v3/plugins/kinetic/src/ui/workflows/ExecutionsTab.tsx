import { useEffect, useState } from "react";
import { ExecutionList, WorkflowCanvasLayout, WorkflowEditorToolbar, WorkflowErrorBar, type ExecutionListItem } from "@twodb/blocks";
import type { Execution, KineticClient, Space, Workflow } from "../lib/kinetic-client";
import { paths } from "../lib/routes";
import { WorkflowTabs } from "./WorkflowTabs";

const triggerLabel = (trigger: any): string | undefined => (trigger && typeof trigger === "object" ? (trigger.kind ?? trigger.type) : undefined);

/** Run history for one workflow. Polls while any run is still live. */
export function ExecutionsTab({
  workflow,
  spaces,
  client,
  navigate,
}: {
  workflow: Workflow;
  spaces: Space[];
  client: KineticClient;
  navigate: (path: string) => void;
}) {
  const [runs, setRuns] = useState<Execution[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<string | null>(null);
  const live = runs.some((r) => ["queued", "running", "waiting"].includes(r.status));

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      client
        .executions(workflow.id)
        .then((r) => !cancelled && (setRuns(r), setError(null)))
        .catch((e) => !cancelled && setError((e as Error).message))
        .finally(() => !cancelled && setLoading(false));
    void load();
    if (!live) return () => void (cancelled = true);
    const timer = setInterval(() => void load(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [client, workflow.id, live]);

  const items: ExecutionListItem[] = runs.map((r) => ({ ...r, trigger: triggerLabel(r.trigger) }));
  return (
    <WorkflowCanvasLayout
      toolbar={<ExecutionsHeader workflow={workflow} spaces={spaces} navigate={navigate} />}
      tabs={<WorkflowTabs workflowId={workflow.id} active="executions" navigate={navigate} />}
      banner={error ? <WorkflowErrorBar>{error}</WorkflowErrorBar> : null}
    >
      <ExecutionList executions={items} loading={loading} onOpen={(id) => navigate(paths.execution(workflow.id, id))} />
    </WorkflowCanvasLayout>
  );
}

/** Read-only toolbar variant: same chrome as the editor, actions live on the Editor tab. */
function ExecutionsHeader({ workflow, spaces, navigate }: { workflow: Workflow; spaces: Space[]; navigate: (path: string) => void }) {
  return (
    <WorkflowEditorToolbar
      name={workflow.name}
      onNameChange={() => {}}
      spaces={spaces}
      spaceId={workflow.spaceId}
      onSpaceChange={() => {}}
      draftVersion={workflow.draftVersion}
      publishedVersion={workflow.publishedVersion}
      onBack={() => navigate(paths.home())}
      onSave={() => navigate(paths.editor(workflow.id))}
      onPublish={() => navigate(paths.editor(workflow.id))}
      onRun={() => navigate(paths.editor(workflow.id))}
      readOnly
    />
  );
}

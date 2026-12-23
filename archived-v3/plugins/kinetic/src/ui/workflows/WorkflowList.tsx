import { WorkflowList as WorkflowListView } from "@twodb/blocks";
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
  const find = (id: string) => workflows.find((w) => w.id === id)!;
  return (
    <WorkflowListView
      workflows={workflows.map((w) => ({
        id: w.id,
        name: w.name,
        nodeCount: w.definition.nodes.length,
        triggerKind: w.definition.nodes[0]?.config.kind,
        published: !!w.publishedVersion,
        enabled: w.enabled,
        draftVersion: w.draftVersion,
      }))}
      loading={loading}
      error={error}
      onCreate={onCreate}
      onOpen={(id) => onOpen(find(id))}
      onExecutions={(id) => onExecutions(find(id))}
      onDelete={(id) => onDelete(find(id))}
    />
  );
}

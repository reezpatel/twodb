import { GitBranch, Play, Plus, Trash2 } from "lucide-react";
import { Alert } from "../design-elements/atoms/alert/alert";
import { Button } from "../design-elements/atoms/button/button";
import { EmptyState } from "../ui/empty-state/empty-state";
import { IconButton } from "../ui/icon-button/icon-button";
import { Page, Stack } from "../ui/layout/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table/table";
import { WorkflowStateBadge } from "./workflow-status";

export interface WorkflowListItem {
  id: string;
  name: string;
  nodeCount: number;
  triggerKind?: string;
  published: boolean;
  enabled: boolean;
  draftVersion: number;
}

export interface WorkflowListProps {
  workflows: WorkflowListItem[];
  loading?: boolean;
  error?: string | null;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onExecutions: (id: string) => void;
  onDelete: (id: string) => void;
}

/** Landing screen: header, list/empty state of workflows. */
function WorkflowList({ workflows, loading, error, onCreate, onOpen, onExecutions, onDelete }: WorkflowListProps) {
  return (
    <Stack fill>
      <Stack as="header" direction="row" justify="between" align="center" divider="bottom" padding="md" className="px-6">
        <Stack direction="row" gap="md" align="center">
          <span className="grid size-10 place-items-center rounded-xl bg-ink text-paper">
            <GitBranch className="size-5" />
          </span>
          <div>
            <h1 className="font-sans text-xl font-semibold text-ink">Kinetic</h1>
            <p className="text-sm text-ink-muted">Workflow automation</p>
          </div>
        </Stack>
        <Button onClick={onCreate}>
          <Plus /> New workflow
        </Button>
      </Stack>
      <Page width="wide">
        {error ? <Alert tone="danger" className="mb-4">{error}</Alert> : null}
        {loading ? (
          <p className="text-ink-muted">Loading workflows…</p>
        ) : workflows.length === 0 ? (
          <EmptyState
            icon={<GitBranch />}
            title="Automate your first workflow"
            description="Connect triggers, scripts, agents and tools."
            action={<Button onClick={onCreate}>Create workflow</Button>}
            className="rounded-xl border border-dashed border-outline py-24"
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-outline bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Workflow</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Version</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {workflows.map((w) => (
                  <TableRow key={w.id}>
                    <TableCell className="cursor-pointer" onClick={() => onOpen(w.id)}>
                      <div className="font-medium text-ink">{w.name}</div>
                      <div className="text-xs text-ink-muted">
                        {w.nodeCount} nodes{w.triggerKind ? ` · ${w.triggerKind} trigger` : ""}
                      </div>
                    </TableCell>
                    <TableCell>
                      <WorkflowStateBadge published={w.published} enabled={w.enabled} />
                    </TableCell>
                    <TableCell className="text-ink-muted">v{w.draftVersion}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <IconButton label="Latest execution" onClick={() => onExecutions(w.id)}>
                          <Play />
                        </IconButton>
                        <IconButton label="Delete workflow" variant="danger" onClick={() => onDelete(w.id)}>
                          <Trash2 />
                        </IconButton>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Page>
    </Stack>
  );
}

export { WorkflowList };

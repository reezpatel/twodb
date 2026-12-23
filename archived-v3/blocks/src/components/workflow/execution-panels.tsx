import * as React from "react";
import { ArrowLeft, Ban, Play, RotateCcw } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { IconButton } from "../ui/icon-button/icon-button";
import { JsonView } from "../ui/json/json-editor";
import { Stack } from "../ui/layout/layout";
import { EmptyState } from "../ui/empty-state/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table/table";
import { SegmentedControl } from "../ui/segmented-control/segmented-control";
import { RunStatusBadge } from "./workflow-status";

export interface ExecutionToolbarProps {
  shortId: string;
  version: number;
  createdAt: string;
  status: string;
  active: boolean;
  onBack: () => void;
  onCancel: () => void;
  onRetry: () => void;
}

function ExecutionToolbar({ shortId, version, createdAt, status, active, onBack, onCancel, onRetry }: ExecutionToolbarProps) {
  return (
    <Stack as="header" direction="row" gap="md" align="center" divider="bottom" padding="md" className="min-h-16">
      <IconButton label="Back" onClick={onBack}>
        <ArrowLeft />
      </IconButton>
      <div>
        <h1 className="font-sans font-semibold text-ink">Execution {shortId}</h1>
        <p className="text-xs text-ink-muted">
          Workflow v{version} · {new Date(createdAt).toLocaleString()}
        </p>
      </div>
      <RunStatusBadge status={status} />
      <Stack direction="row" gap="sm" className="ml-auto">
        {active ? (
          <Button variant="secondary" onClick={onCancel}>
            <Ban /> Cancel
          </Button>
        ) : null}
        <Button variant="secondary" onClick={onRetry}>
          <RotateCcw /> Retry
        </Button>
      </Stack>
    </Stack>
  );
}

export type NodeRunTab = "input" | "output" | "logs" | "details";

export interface NodeRunDetailProps {
  name: string;
  type: string;
  attempts: number;
  status: string;
  tab: NodeRunTab;
  onTabChange: (tab: NodeRunTab) => void;
  error?: unknown;
  /** Value for the current tab. */
  value: unknown;
  /** Extra links/actions under the JSON. */
  footer?: React.ReactNode;
}

function NodeRunDetail({ name, type, attempts, status, tab, onTabChange, error, value, footer }: NodeRunDetailProps) {
  return (
    <>
      <div className="border-b border-outline p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-medium text-ink">{name}</h2>
            <p className="text-xs capitalize text-ink-muted">
              {type} · {attempts} attempts
            </p>
          </div>
          <RunStatusBadge status={status} />
        </div>
        <SegmentedControl
          className="mt-3"
          aria-label="Node run view"
          value={tab}
          onChange={onTabChange}
          options={(["input", "output", "logs", "details"] as const).map((t) => ({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) }))}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {error ? <pre className="mb-3 rounded-lg bg-destructive/10 p-3 text-xs break-words whitespace-pre-wrap text-destructive">{JSON.stringify(error, null, 2)}</pre> : null}
        <JsonView value={value} />
        {footer}
      </div>
    </>
  );
}

export interface ExecutionSummaryProps {
  trigger: unknown;
  variables: unknown;
  output: unknown;
  footer?: React.ReactNode;
}

/** Shown when no node is selected. */
function ExecutionSummary({ trigger, variables, output, footer }: ExecutionSummaryProps) {
  const h = "mt-6 mb-2 font-sans text-xs font-medium uppercase text-ink-muted";
  return (
    <div className="p-5">
      <h2 className="font-medium text-ink">Execution details</h2>
      <p className="mt-1 text-sm text-ink-muted">Select a node to inspect its exact input, output, logs and external run.</p>
      <h3 className={h}>Trigger</h3>
      <JsonView value={trigger} />
      <h3 className={h}>Variables by node key</h3>
      <JsonView value={variables} />
      <h3 className={h}>Final output</h3>
      <JsonView value={output} />
      {footer}
    </div>
  );
}

export interface ExecutionListItem {
  id: string;
  status: string;
  version: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Human trigger label, e.g. "manual" or "webhook". */
  trigger?: string;
}

export interface ExecutionListProps {
  executions: ExecutionListItem[];
  loading?: boolean;
  activeId?: string | null;
  onOpen: (id: string) => void;
}

function duration(start: string | null, end: string | null): string {
  if (!start) return "—";
  const ms = (end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime();
  if (ms < 1000) return `${Math.max(ms, 0)} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

/** Run history of one workflow: newest first, click a row to open it. */
function ExecutionList({ executions, loading, activeId, onOpen }: ExecutionListProps) {
  if (loading && !executions.length) return <p className="p-6 text-sm text-ink-muted">Loading executions…</p>;
  if (!executions.length) return <EmptyState icon={<Play />} title="No executions yet" description="Run the workflow to see its history here." size="fill" />;
  return (
    <div className="overflow-y-auto p-4">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Execution</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Trigger</TableHead>
            <TableHead>Version</TableHead>
            <TableHead>Started</TableHead>
            <TableHead className="text-right">Duration</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {executions.map((run) => (
            <TableRow key={run.id} data-state={run.id === activeId ? "selected" : undefined} className="cursor-pointer" onClick={() => onOpen(run.id)}>
              <TableCell className="font-mono text-xs">{run.id.slice(-8)}</TableCell>
              <TableCell>
                <RunStatusBadge status={run.status} />
              </TableCell>
              <TableCell className="capitalize text-ink-muted">{run.trigger ?? "—"}</TableCell>
              <TableCell className="text-ink-muted">v{run.version}</TableCell>
              <TableCell className="text-ink-muted">{new Date(run.startedAt ?? run.createdAt).toLocaleString()}</TableCell>
              <TableCell className="text-right text-ink-muted">{duration(run.startedAt, run.finishedAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export { ExecutionToolbar, NodeRunDetail, ExecutionSummary, ExecutionList };

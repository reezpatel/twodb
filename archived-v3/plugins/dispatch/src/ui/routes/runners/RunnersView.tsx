import { useState } from "react";
import { Plus } from "lucide-react";
import { Button, RunnerDetail, RunnersPage, type RunnerDetailData, type RunnerJobRow, type RunnerRowData } from "@twodb/blocks";
import type { Runner } from "../../lib/dispatch-client.js";
import { useSharedDispatch } from "../../lib/dispatch-context.js";
import { formatDate, formatRelative } from "../../lib/format.js";
import { useJobs } from "../jobs/hooks/useJobs.js";
import { RunnerExecDialog } from "./partials/RunnerExecDialog.js";

export interface RunnersViewProps {
  name?: string;
  onAddRunner?: () => void;
}

const toRow = (runner: Runner): RunnerRowData => {
  const meta = runner.meta ?? {};
  return {
    id: runner.id,
    name: runner.name,
    status: runner.status,
    platform: `${String(meta.os ?? "?")}/${String(meta.arch ?? "?")}`,
    agent: String(meta.version ?? "?"),
    lastSeen: runner.lastSeenAt ? formatRelative(runner.lastSeenAt) : "Never connected",
  };
};

/** Connected machines, with direct exec and credential revocation. */
export function RunnersView({ name, onAddRunner }: RunnersViewProps) {
  const { runners, client, navigate } = useSharedDispatch();
  const [execFor, setExecFor] = useState<Runner | null>(null);
  const selected = name ? runners.runners.find((runner) => runner.name === name) : undefined;
  const jobs = useJobs(client, selected ? { runnerId: selected.id } : {});

  if (name) {
    const runner: RunnerDetailData | null = selected
      ? {
          name: selected.name,
          status: selected.status,
          hostname: typeof selected.meta.hostname === "string" ? selected.meta.hostname : undefined,
          platform: `${String(selected.meta.os ?? "?")}/${String(selected.meta.arch ?? "?")}`,
          agent: typeof selected.meta.version === "string" ? selected.meta.version : undefined,
          pid: typeof selected.meta.pid === "number" ? selected.meta.pid : undefined,
          lastSeen: selected.lastSeenAt ? formatRelative(selected.lastSeenAt) : "Never connected",
          registered: formatDate(selected.createdAt),
          system: selected.meta.system,
        }
      : null;
    const recentJobs: RunnerJobRow[] = jobs.jobs.map((job) => ({
      id: job.id,
      command: job.command,
      status: job.status,
      started: formatRelative(job.startedAt),
      exitCode: job.exitCode,
    }));
    return (
      <>
        <RunnerDetail
          runner={runner}
          name={name}
          jobs={recentJobs}
          busy={runners.busy}
          error={runners.error || jobs.error}
          onExec={selected ? () => setExecFor(selected) : undefined}
          onRemove={
            selected
              ? () => {
                  void runners.remove(selected.name).then(() => navigate("/runners"));
                }
              : undefined
          }
          onOpenJob={(job) => navigate(`/jobs/${encodeURIComponent(job.id)}`)}
        >
          {execFor ? <RunnerExecDialog runner={execFor} onClose={() => setExecFor(null)} /> : null}
        </RunnerDetail>
      </>
    );
  }

  const byId = new Map(runners.runners.map((runner) => [runner.id, runner]));
  return (
    <RunnersPage
      runners={runners.runners.map(toRow)}
      busy={runners.busy}
      error={runners.error}
      actions={
        onAddRunner ? (
          <Button size="sm" onClick={onAddRunner}>
            <Plus /> Add runner
          </Button>
        ) : undefined
      }
      onExec={(row) => setExecFor(byId.get(row.id) ?? null)}
      onDelete={(row) => {
        const runner = byId.get(row.id);
        if (runner) void runners.remove(runner.name);
      }}
    >
      {execFor ? <RunnerExecDialog runner={execFor} onClose={() => setExecFor(null)} /> : null}
    </RunnersPage>
  );
}

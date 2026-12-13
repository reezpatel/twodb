import { Terminal, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";
import { DataCell, DataRow, DataTable, TableCard, TableEmpty } from "../design-elements/atoms/data-table/data-table";
import { MenuButton } from "../design-elements/atoms/menu-button/menu-button";
import { Alert } from "../design-elements/atoms/alert/alert";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card/card";
import { DescriptionList } from "../ui/description-list/description-list";
import { EmptyState } from "../ui/empty-state/empty-state";
import { PageHeader } from "../ui/page-header/page-header";
import { StatusDot } from "../analytics/stat-widget";

export interface RunnerDetailData {
  name: string;
  status: "online" | "offline";
  hostname?: string;
  /** e.g. "linux/amd64". */
  platform?: string;
  /** Agent version. */
  agent?: string;
  pid?: number | string;
  /** Already formatted, e.g. "2 min ago" or "Never connected". */
  lastSeen: string;
  /** Already formatted, e.g. "Sep 2, 2026". */
  registered?: string;
}

export interface RunnerJobRow {
  id: string;
  command: string;
  status: "running" | "completed" | "failed" | "terminated";
  /** Already formatted. */
  started: string;
  exitCode?: number | null;
}

export interface RunnerDetailProps {
  /** `null` renders the "not found" state for `name`. */
  runner: RunnerDetailData | null;
  /** Name from the URL, used when `runner` is null. */
  name?: string;
  jobs?: RunnerJobRow[];
  busy?: boolean;
  error?: string | null;
  onExec?: () => void;
  onRemove?: () => void;
  onOpenJob?: (job: RunnerJobRow) => void;
  /** Rendered at the end of the page, e.g. the exec dialog or its output. */
  children?: ReactNode;
}

const JOB_TONE = { running: "info", completed: "success", failed: "danger", terminated: "neutral" } as const;

/** One runner: status and actions, host details, and the jobs it has run. */
export function RunnerDetail({ runner, name, jobs = [], busy = false, error, onExec, onRemove, onOpenJob, children }: RunnerDetailProps) {
  if (!runner) {
    return (
      <section aria-label="Runner">
        <PageHeader title={name ?? "Runner"} description="One registered execution host." />
        <EmptyState title={`No runner named “${name ?? ""}” is registered in this workspace.`} />
      </section>
    );
  }
  const online = runner.status === "online";
  const details = [
    { label: "Host", value: runner.hostname ?? "—" },
    { label: "Platform", value: runner.platform ?? "—" },
    { label: "Agent", value: runner.agent ? <span className="font-mono">{runner.agent}</span> : "—" },
    ...(runner.pid !== undefined ? [{ label: "PID", value: <span className="font-mono">{runner.pid}</span> }] : []),
    { label: "Last seen", value: runner.lastSeen },
    ...(runner.registered ? [{ label: "Registered", value: runner.registered }] : []),
  ];

  return (
    <section aria-label={`Runner ${runner.name}`} className="grid gap-4">
      <PageHeader
        className="mb-0"
        title={
          <span className="flex items-center gap-2.5">
            <StatusDot tone={online ? "ok" : "idle"} />
            {runner.name}
            <Badge tone={online ? "success" : "neutral"}>{runner.status}</Badge>
          </span>
        }
        description="One registered execution host."
        actions={
          <>
            <Button size="sm" variant="secondary" disabled={!online} onClick={onExec}>
              <Terminal /> Exec
            </Button>
            <MenuButton
              variant="secondary"
              size="iconMd"
              disabled={busy}
              aria-label={`Actions for ${runner.name}`}
              items={[{ id: "remove", label: "Remove runner", icon: <Trash2 />, destructive: true, onSelect: onRemove }]}
            />
          </>
        }
      />
      {error ? <Alert tone="danger" icon>{error}</Alert> : null}
      {!online ? <Alert tone="warning" icon>This runner is offline. Commands and jobs wait until it reconnects.</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <DescriptionList items={details} />
        </CardContent>
      </Card>
      <div className="grid gap-2">
        <h3 className="font-sans text-[15px] font-semibold text-ink">Recent jobs</h3>
        <TableCard>
          {!jobs.length ? (
            <TableEmpty>No jobs have run on this runner yet.</TableEmpty>
          ) : (
            <DataTable columns={["Command", "Status", { label: "Started", mobile: false }, { label: "Exit", mobile: false }]}>
              {jobs.map((j) => (
                <DataRow key={j.id} onClick={onOpenJob ? () => onOpenJob(j) : undefined}>
                  <DataCell tone="mono" truncate="md">{j.command}</DataCell>
                  <DataCell><Badge tone={JOB_TONE[j.status]}>{j.status}</Badge></DataCell>
                  <DataCell hideOnMobile tone="muted">{j.started}</DataCell>
                  <DataCell hideOnMobile tone="mono" numeric>{j.exitCode ?? "—"}</DataCell>
                </DataRow>
              ))}
            </DataTable>
          )}
        </TableCard>
      </div>
      {children}
    </section>
  );
}

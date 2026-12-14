import { ArrowDown, ArrowUp, Cpu, HardDrive, MemoryStick, Network, Terminal, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";
import { TableCard, TableEmpty } from "../design-elements/atoms/data-table/data-table";
import { MenuButton } from "../design-elements/atoms/menu-button/menu-button";
import { Alert } from "../design-elements/atoms/alert/alert";
import { Card, CardContent } from "../ui/card/card";
import { DescriptionList } from "../ui/description-list/description-list";
import { EmptyState } from "../ui/empty-state/empty-state";
import { PageHeader } from "../ui/page-header/page-header";
import { ProgressBar } from "../ui/progress/progress";
import { StatusDot } from "../analytics/stat-widget";
import { formatDataRate, formatFileSize } from "../../lib/format";

export interface RunnerSystemStats {
  hostname?: string;
  os?: string;
  platform?: string;
  version?: string;
  reportedAt?: string;
  network?: { receiveBytesPerSecond?: number; transmitBytesPerSecond?: number };
  cpu?: { cores?: number; model?: string; usedPercent?: number };
  memory?: { totalBytes?: number; usedBytes?: number; usedPercent?: number };
  disks?: Array<{ name: string; mountpoint?: string; totalBytes: number; usedBytes: number; usedPercent: number }>;
}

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
  /** Latest real metrics reported by the runner; omitted for older agents. */
  system?: RunnerSystemStats;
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

function UsageStat({ icon, label, percent, detail, caption }: { icon: ReactNode; label: string; percent?: number; detail: string; caption?: string }) {
  const value = typeof percent === "number" && Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : undefined;
  return (
    <div className="grid gap-2.5 rounded-lg border border-outline bg-card p-3">
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-elevation-3 text-ink-muted [&_svg]:size-4">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium text-ink">{label}</p>
          {caption ? (
            <p className="truncate text-[11px] text-ink-muted" title={caption}>
              {caption}
            </p>
          ) : null}
        </div>
        <strong className="text-[13px] font-medium text-ink tabular-nums">{value === undefined ? "—" : `${Math.round(value)}%`}</strong>
      </div>
      <ProgressBar value={value ?? 0} tone="ion" size="sm" aria-label={`${label} usage`} />
      <p className="text-[11px] text-ink-muted tabular-nums">{detail}</p>
    </div>
  );
}

function RunnerSystemPanel({ system }: { system: RunnerSystemStats }) {
  const cpu = system.cpu;
  const memory = system.memory;
  const cpuPercent = cpu?.usedPercent;
  const memoryPercent = memory?.usedPercent;
  return (
    <div className="grid gap-2" aria-label="System stats">
      <h3 className="font-sans text-[15px] font-semibold text-ink">System</h3>
      <div className="grid gap-2">
        <UsageStat
          icon={<Cpu />}
          label="CPU"
          percent={cpuPercent}
          caption={[cpu?.cores ? `${cpu.cores} cores` : "", cpu?.model].filter(Boolean).join(" · ")}
          detail={cpuPercent === undefined ? "Waiting for CPU metrics" : "Current processor usage"}
        />
        <UsageStat
          icon={<MemoryStick />}
          label="Memory"
          percent={memoryPercent}
          caption={memory?.totalBytes ? formatFileSize(memory.totalBytes) : undefined}
          detail={
            memory?.usedBytes !== undefined && memory.totalBytes !== undefined
              ? `${formatFileSize(memory.usedBytes)} used of ${formatFileSize(memory.totalBytes)}`
              : "Waiting for memory metrics"
          }
        />
      </div>
      {system.network ? (
        <div className="grid gap-3 rounded-lg border border-outline bg-card p-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-elevation-3 text-ink-muted [&_svg]:size-4">
              <Network />
            </span>
            <p className="text-[12px] font-medium text-ink">Network</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex items-center gap-2">
              <ArrowDown className="size-4 text-info" aria-hidden />
              <div>
                <p className="text-[10px] text-ink-muted">Download</p>
                <p className="text-[13px] font-medium text-ink tabular-nums">
                  {system.network.receiveBytesPerSecond === undefined ? "—" : formatDataRate(system.network.receiveBytesPerSecond)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ArrowUp className="size-4 text-success" aria-hidden />
              <div>
                <p className="text-[10px] text-ink-muted">Upload</p>
                <p className="text-[13px] font-medium text-ink tabular-nums">
                  {system.network.transmitBytesPerSecond === undefined ? "—" : formatDataRate(system.network.transmitBytesPerSecond)}
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {system.disks?.length ? (
        <div className="grid gap-4 rounded-lg border border-outline bg-card p-3">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-elevation-3 text-ink-muted [&_svg]:size-4">
              <HardDrive />
            </span>
            <div>
              <p className="text-[12px] font-medium text-ink">Storage</p>
              <p className="text-[11px] text-ink-muted">
                {system.disks.length} {system.disks.length === 1 ? "disk" : "disks"}
              </p>
            </div>
          </div>
          <div className="grid gap-3">
            {system.disks.map((disk) => {
              const label = disk.mountpoint || disk.name;
              const value = Math.max(0, Math.min(100, disk.usedPercent));
              return (
                <div key={`${disk.name}:${disk.mountpoint}`} className="grid gap-1.5">
                  <div className="flex items-center justify-between gap-3 text-[11px]">
                    <span className="min-w-0 truncate text-ink">{label}</span>
                    <strong className="shrink-0 font-medium text-ink tabular-nums">{Math.round(value)}%</strong>
                  </div>
                  <ProgressBar value={value} tone="ion" size="sm" aria-label={`${label} disk usage`} />
                  <p className="text-[11px] text-ink-muted tabular-nums">
                    {formatFileSize(disk.usedBytes)} used of {formatFileSize(disk.totalBytes)}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** One runner: status and actions, host details, and the jobs it has run. */
export function RunnerDetail({ runner, name, jobs = [], busy = false, error, onExec, onRemove, onOpenJob, children }: RunnerDetailProps) {
  if (!runner) {
    return (
      <section aria-label="Runner">
        <PageHeader title={name ?? "Runner"} />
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
      {error ? (
        <Alert tone="danger" icon>
          {error}
        </Alert>
      ) : null}
      {!online ? (
        <Alert tone="warning" icon>
          This runner is offline. Commands and jobs wait until it reconnects.
        </Alert>
      ) : null}
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="grid gap-2">
          <h3 className="font-sans text-[15px] font-semibold text-ink">Details</h3>
          <Card>
            <CardContent>
              <DescriptionList items={details} labelWidth="lg" />
            </CardContent>
          </Card>
          {runner.system ? <RunnerSystemPanel system={runner.system} /> : null}
        </div>
        <div className="grid min-w-0 gap-2">
          <h3 className="font-sans text-[15px] font-semibold text-ink">Recent jobs</h3>
          <TableCard className="overflow-y-auto md:max-h-[calc(100dvh-14rem)]">
            {!jobs.length ? (
              <TableEmpty>No jobs have run on this runner yet.</TableEmpty>
            ) : (
              <ul className="divide-y divide-outline">
                {jobs.map((job) => {
                  const content = (
                    <>
                      <div className="flex min-w-0 items-start gap-2">
                        <Badge tone={JOB_TONE[job.status]} shape="pill" size="sm" className="mt-px shrink-0">
                          {job.status}
                        </Badge>
                        <span className="min-w-0 flex-1 font-mono text-[12px] break-words text-ink">{job.command}</span>
                      </div>
                      <div className="mt-2 flex items-center gap-3 pl-1 text-[11px] text-ink-muted">
                        <span>{job.started}</span>
                        <span className="font-mono tabular-nums">Exit {job.exitCode ?? "—"}</span>
                      </div>
                    </>
                  );
                  return (
                    <li key={job.id}>
                      {onOpenJob ? (
                        <button
                          type="button"
                          className="w-full px-3 py-3 text-left outline-none transition-colors hover:bg-elevation-3 focus-visible:bg-elevation-3 focus-visible:outline-2 focus-visible:outline-ion-deep"
                          onClick={() => onOpenJob(job)}
                          aria-label={`${job.command}, ${job.status}`}
                        >
                          {content}
                        </button>
                      ) : (
                        <div className="px-3 py-3">{content}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </TableCard>
        </div>
      </div>
      {children}
    </section>
  );
}

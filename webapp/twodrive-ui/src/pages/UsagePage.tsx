import { useQuery } from "@tanstack/react-query";
import { Alert, EmptyState, Page, Stack, Text } from "@twodb/blocks";
import { Database, HardDrive, Users } from "lucide-react";
import { useDrive } from "../context.tsx";
import { formatBytes } from "../domain.ts";
import { LoadingRows } from "../parts/Status.tsx";

export function UsagePage() {
  const { host } = useDrive();
  const usage = useQuery({ queryKey: ["usage", "twodrive.usage"], queryFn: () => host.call("twodrive.usage", {}) });
  const rows = usage.data?.items ?? [];
  const personal = rows.filter((row) => row.kind === "personal");
  const shared = rows.filter((row) => row.kind === "shared");
  const mounts = rows.filter((row) => row.kind === "mount");
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    <div><Text variant="label">Workspace-wide physical usage</Text><h1 className="td-page-title mt-2">Storage use</h1><p className="td-page-description">Member totals, shared drives and measured mount indexes. No private file or folder names are included.</p></div>
    <div className="td-usage-totals"><div><Database aria-hidden /><span><strong>{usage.data ? formatBytes(usage.data.total_bytes) : "—"}</strong><small>total physical bytes</small></span></div><div><HardDrive aria-hidden /><span><strong>{usage.data?.total_files.toLocaleString() ?? "—"}</strong><small>files and indexed entries</small></span></div><div><Users aria-hidden /><span><strong>{personal.length}</strong><small>members with usage</small></span></div></div>
    <Alert tone="neutral">Personal storage is unlimited here; no fake quota percentage is shown. Active, pending and trashed bytes are included in physical totals.</Alert>
    {usage.error && !usage.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void usage.refetch() }}>{usage.error instanceof Error ? usage.error.message : "Usage could not be read."}</Alert> : usage.isPending ? <LoadingRows /> : <>
      <UsageSection title="Members" description="Personal My Files usage by member display name. Shared-drive bytes are not charged to a user." rows={personal} personal />
      <UsageSection title="Shared drives" description="Workspace-managed storage, attributed to the drive and its manager." rows={shared} />
      <UsageSection title="Server & NAS mounts" description="Measured index totals, not managed TwoDB allocations. An unavailable mount retains its last good total." rows={mounts} />
    </>}
  </Stack></Page>;
}

function UsageSection({ title, description, rows, personal = false }: { title: string; description: string; rows: import("../api/twodrive.ts").UsageRow[]; personal?: boolean }) {
  return <section className="td-usage-section"><div><Text as="h2" variant="heading">{title}</Text><Text variant="caption">{description}</Text></div>{rows.length ? <div className="td-usage-table-wrap"><table className="td-usage-table"><thead><tr><th>Name</th><th>Physical</th><th>Active</th><th>Trash</th><th>Pending</th><th>Files</th><th>State</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><strong>{personal ? row.name : row.name}</strong>{row.manager_name ? <small>Managed by {row.manager_name}</small> : null}</td><td>{formatBytes(row.bytes)}</td><td>{formatBytes(row.active_bytes)}</td><td>{formatBytes(row.trash_bytes)}</td><td>{formatBytes(row.pending_bytes)}</td><td>{row.files.toLocaleString()}</td><td>{row.state ?? "managed"}</td></tr>)}</tbody></table></div> : <EmptyState size="sm" title={`No ${title.toLowerCase()} usage`} />}</section>;
}

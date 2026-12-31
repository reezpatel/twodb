import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, CardContent, Page, Stack, Text } from "@twodb/blocks";
import { AllocationSlider, StorageOverview, type AllocationSegment, type StorageFile, type StorageKind } from "@twodb/blocks/compound";
import { Server } from "lucide-react";
import { useNavigate } from "react-router";
import { useDrive } from "../context.tsx";
import { formatBytes } from "../domain.ts";
import { LoadingRows } from "../parts/Status.tsx";
import type { UsageRow } from "../api/twodrive.ts";

const colors: AllocationSegment["color"][] = ["info", "success", "warning", "transmute", "ion"];

/** Real workspace accounting, with no invented personal quota. */
export function UsagePage() {
  const { host } = useDrive();
  const navigate = useNavigate();
  const usage = useQuery({ queryKey: ["usage", "twodrive.usage"], queryFn: () => host.call("twodrive.usage", {}) });
  const rows = usage.data?.items ?? [];
  const managed = rows.filter((row) => row.kind !== "mount");
  const mounts = rows.filter((row) => row.kind === "mount");
  const total = usage.data?.total_bytes ?? managed.reduce((sum, row) => sum + row.bytes, 0);
  const segments: AllocationSegment[] = managed.map((row, index) => ({ id: row.id, label: row.name, color: colors[index % colors.length] }));
  const values = managed.map((row) => total ? Math.max(1, Math.round(row.bytes / total * 100)) : 0);
  const sum = values.reduce((a, b) => a + b, 0);
  if (sum > 0 && values.length) values[0] = Math.max(0, values[0]! + 100 - sum);
  const kinds = breakdown(managed);
  const files: StorageFile[] = [];
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="xl" className="mx-auto max-w-6xl">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><Text type="label">Workspace</Text><Text as="h1" type="heading-3" className="mt-2">Storage use</Text><Text type="body-muted" className="mt-2">A clear account of the files your workspace keeps.</Text></div><Badge tone="success" size="sm">Live workspace usage</Badge></div>
    {usage.error && !usage.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void usage.refetch() }}>Usage could not be read.</Alert> : usage.isPending ? <LoadingRows /> : <>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.65fr)]">
        <Card><CardContent className="p-5 sm:p-6"><AllocationSlider title="Managed storage" segments={segments} value={values} total={total} formatAmount={(value) => formatBytes(value)} mode="readOnly" showReset={false} /></CardContent></Card>
        <Card><CardContent className="grid content-start gap-4 p-6"><div className="flex items-start gap-3"><span className="typ-body grid size-10 shrink-0 place-items-center rounded-md bg-elevation-3"><Server /></span><div><Text type="body-bold">Host storage</Text><Text type="caption" className="mt-1">Indexed, not copied to TwoDB</Text></div></div><div><Text as="strong" type="heading-2">{formatBytes(mounts.reduce((sum, row) => sum + row.bytes, 0))}</Text><Text type="body-muted" className="mt-1">on approved host mounts</Text></div><div className="border-t border-outline pt-4"><Text type="caption">{mounts.reduce((sum, row) => sum + row.files, 0).toLocaleString()} indexed files</Text></div><Button variant="outline" size="md" onClick={() => void navigate("/mounts")}>Manage mounts</Button></CardContent></Card>
      </div>
      <StorageOverview title="Files by drive" plan="managed workspace storage" mode="unlimited" upgradeHint=" " limit={Math.max(total, 1)} breakdown={kinds} largestFiles={files} />
      <Text type="caption">{formatBytes(total)} across {usage.data?.total_files.toLocaleString() ?? managed.reduce((sum, row) => sum + row.files, 0).toLocaleString()} managed files. Active files, pending uploads and Trash are included; host mounts are reported separately.</Text>
    </>}
  </Stack></Page>;
}

function breakdown(rows: UsageRow[]): StorageKind[] {
  return rows.map((row) => ({ kind: "folder", label: `${row.name} · ${row.files.toLocaleString()} files`, size: row.bytes }));
}

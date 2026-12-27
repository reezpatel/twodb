import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, CardContent, EmptyState, Meter, Page, Stack, Text } from "@twodb/blocks";
import { Activity, X } from "lucide-react";
import { useDrive, useActionError } from "../context.tsx";
import { formatBytes, totalProgress } from "../domain.ts";
import { LoadingRows } from "../parts/Status.tsx";
import type { OperationInfo } from "../api/twodrive.ts";

export function OperationsPage() {
  const { host } = useDrive();
  const problem = useActionError();
  const query = useQuery({
    queryKey: ["operations", "twodrive.operation.list"],
    queryFn: () => host.call("twodrive.operation.list", { limit: 200 }),
    refetchInterval: (current) => current.state.data?.items.some((item) => ["queued", "running"].includes(item.state)) ? 1500 : false,
  });
  const batches = useQuery({ queryKey: ["operations", "twodrive.batch.list"], queryFn: () => host.call("twodrive.batch.list", { limit: 50 }), refetchInterval: (current) => current.state.data?.items.some((batch) => ["queued", "running"].includes(batch.state)) ? 2000 : false });
  const operations = query.data?.items ?? [];
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    <div className="td-page-heading"><div><Text variant="label">Background work</Text><h1 className="td-page-title mt-2">Activity</h1><p className="td-page-description">Actual server progress for copies, moves and mount scans. Completed host work is not rolled back by cancellation.</p></div></div>
    {batches.data?.items.length ? <section className="grid gap-3"><Text as="h2" variant="heading">Recorded upload batches</Text>{batches.data.items.map((batch) => <Card key={batch.id}><CardContent className="grid gap-3"><div className="flex items-center justify-between gap-3"><Text type="body-bold">Upload batch {batch.id}</Text><Badge size="sm" tone={batch.failed ? "danger" : batch.state === "complete" ? "success" : "neutral"}>{batch.state}</Badge></div><Text variant="caption">{batch.ready} ready · {batch.failed} failed · {batch.pending} pending · {batch.cancelled} cancelled</Text>{batch.failed || batch.pending ? <Alert tone="warning">Completed files are saved. Failed or interrupted browser transfers cannot resume bytes after refresh; return to the destination folder and select those files again. The recorded errors below identify them.</Alert> : null}{batch.entries.filter((entry) => entry.state === "failed").map((entry) => <Text key={entry.relative_path} variant="danger">{entry.relative_path}: {entry.error ?? "Interrupted"}</Text>)}</CardContent></Card>)}</section> : null}
    {query.error && !query.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void query.refetch() }}>{query.error instanceof Error ? query.error.message : "Activity could not be read."}</Alert> : query.isPending ? <LoadingRows /> : operations.length ? <div className="grid gap-3">{operations.map((operation) => <OperationCard key={operation.id} operation={operation} cancel={() => void host.call("twodrive.operation.cancel", { operation_id: operation.id }).then(() => query.refetch()).catch(problem)} />)}</div> : <EmptyState icon={<Activity />} title="No background operations" description="Copies, moves and mount scans will appear here with their real state." />}
  </Stack></Page>;
}

function OperationCard({ operation, cancel }: { operation: OperationInfo; cancel(): void }) {
  const active = ["queued", "running"].includes(operation.state);
  return <Card><CardContent className="grid gap-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2"><Text as="h2" variant="heading" className="capitalize">{operation.kind.replaceAll("_", " ")}</Text><Badge size="sm" tone={operation.state === "failed" ? "danger" : operation.state === "complete" ? "success" : "neutral"}>{operation.state}</Badge></div><Text variant="caption" className="mt-1">{operation.done} of {operation.total} items · {formatBytes(operation.bytes_done)} of {formatBytes(operation.bytes_total)}</Text></div>{active ? <Button size="compact" variant="outlineDanger" onClick={cancel}><X />Cancel remaining</Button> : null}</div><Meter label={`${operation.kind} progress`} part={totalProgress(operation.done, operation.total)} value={`${operation.done}/${operation.total}`} />{operation.error ? <Alert tone="danger">{operation.error}</Alert> : null}</CardContent></Card>;
}

import { Alert, Badge, Button, IconButton, Meter, Text } from "@twodb/blocks";
import { CheckCircle2, ChevronDown, ChevronUp, CircleX, RotateCcw, UploadCloud, X } from "lucide-react";
import { useState } from "react";
import { useUploads } from "../context.tsx";
import { formatBytes, totalProgress } from "../domain.ts";

export function UploadStatus() {
  const summary = useUploads();
  const [open, setOpen] = useState(false);
  if (!summary.batches.length) return null;
  const part = totalProgress(summary.uploadedBytes, summary.totalBytes);
  return <section className="td-transfer-panel" aria-label="Upload activity">
    <button className="td-transfer-heading" aria-expanded={open} onClick={() => setOpen(!open)}>
      <UploadCloud aria-hidden /><span className="min-w-0 flex-1 text-left"><strong>{summary.active ? "Uploading" : summary.failed ? "Uploads need attention" : "Upload activity"}</strong><small>{summary.complete} complete{summary.failed ? ` · ${summary.failed} failed` : ""}{summary.cancelled ? ` · ${summary.cancelled} cancelled` : ""}</small></span><Badge tone={summary.failed ? "danger" : summary.active ? "info" : "success"} size="sm">{part === undefined ? "—" : `${Math.round(part * 100)}%`}</Badge>{open ? <ChevronDown /> : <ChevronUp />}
    </button>
    {open ? <div className="td-transfer-body">
      <Meter label="Total uploaded" part={part} value={`${formatBytes(summary.uploadedBytes)} of ${formatBytes(summary.totalBytes)}`} />
      {summary.failed ? <Alert tone="warning">Failed files keep their selected bytes only while this page stays open. Retry after reconnecting. There is no byte-level resume after refresh.</Alert> : null}
      <BatchList />
    </div> : null}
  </section>;
}

function BatchList() {
  const summary = useUploads();
  return <div className="td-batch-list">{summary.batches.map((batch) => <section key={batch.id} aria-label={`Upload batch from ${new Date(batch.createdAt).toLocaleTimeString()}`}>
    <div className="td-batch-heading"><Text variant="body" weight="medium">Batch · {batch.entries.length} {batch.entries.length === 1 ? "file" : "files"}</Text><div className="flex gap-1"><BatchRetry batchId={batch.id} />{batch.status === "running" ? <BatchCancel batchId={batch.id} /> : null}</div></div>
    <div className="td-batch-entries">{batch.entries.map((entry) => <div className="td-upload-entry" key={entry.id}>
      <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="truncate text-sm text-ink" title={entry.relativePath}>{entry.relativePath}</span>{entry.status === "complete" ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-label="Complete" /> : null}</div><div className="mt-1 flex flex-wrap gap-x-2 text-xs text-ink-muted"><span>{entry.status}</span><span>{formatBytes(entry.file.size)}</span>{entry.status === "uploading" ? <span>{Math.round(entry.progress * 100)}%</span> : null}</div>{entry.error ? <p className="mt-1 text-xs text-destructive" role="alert">{entry.error}</p> : null}{entry.status === "uploading" ? <div role="progressbar" aria-label={`Uploading ${entry.relativePath}`} aria-valuenow={Math.round(entry.progress * 100)} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-1 rounded-full bg-ink/10"><div className="h-full rounded-full bg-ion-deep" style={{ width: `${entry.progress * 100}%` }} /></div> : null}</div>
      <EntryActions entryId={entry.id} status={entry.status} />
    </div>)}</div>
  </section>)}</div>;
}

import { useDrive } from "../context.tsx";
function BatchRetry({ batchId }: { batchId: string }) {
  const { uploads } = useDrive();
  const summary = useUploads();
  const batch = summary.batches.find((candidate) => candidate.id === batchId);
  if (!batch?.entries.some((entry) => entry.status === "failed")) return null;
  return <Button variant="secondary" size="compact" onClick={() => uploads.retryFailed(batchId)}><RotateCcw />Retry failed</Button>;
}
function BatchCancel({ batchId }: { batchId: string }) {
  const { uploads } = useDrive();
  return <Button variant="ghost" size="compact" onClick={() => uploads.cancelBatch(batchId)}><CircleX />Cancel remaining</Button>;
}
function EntryActions({ entryId, status }: { entryId: string; status: string }) {
  const { uploads } = useDrive();
  if (status === "failed") return <IconButton label="Retry this file" size="lg" onClick={() => uploads.retry(entryId)}><RotateCcw /></IconButton>;
  if (["waiting", "creating", "uploading", "finishing"].includes(status)) return <IconButton label="Cancel this file" size="lg" onClick={() => uploads.cancel(entryId)}><X /></IconButton>;
  return null;
}

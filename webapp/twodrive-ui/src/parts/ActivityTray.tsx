import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, IconButton, Meter, Text } from "@twodb/blocks";
import { Activity, ChevronDown, ChevronUp, Minus, UploadCloud, X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useDrive, useUploads, useActionError } from "../context.tsx";
import { formatBytes, totalProgress } from "../domain.ts";
import type { OperationInfo } from "../api/twodrive.ts";

/** Persistent live background work, with the same collapse/minimize affordances on web and Android. */
export function ActivityTray() {
  const { host } = useDrive();
  const navigate = useNavigate();
  const problem = useActionError();
  const uploads = useUploads();
  const [expanded, setExpanded] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const operations = useQuery({ queryKey: ["operations", "twodrive.operation.list", "tray"], queryFn: () => host.call("twodrive.operation.list", { limit: 10 }), refetchInterval: (query) => query.state.data?.items.some((item) => ["queued", "running"].includes(item.state)) ? 2000 : false });
  const running = operations.data?.items.filter((item) => ["queued", "running"].includes(item.state)) ?? [];
  const active = uploads.active || running.length > 0;
  const count = running.length + (uploads.active ? 1 : 0);
  if (minimized) return <div className="fixed right-4 bottom-20 z-40 sm:right-6 sm:bottom-24"><button className="relative grid size-12 place-items-center rounded-full border border-outline bg-elevation-3 text-ink shadow-lg outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" aria-label="Show background activity" title="Show background activity" onClick={() => { setMinimized(false); setExpanded(true); }}><Activity className="size-5" />{count ? <span className="typ-caption-strong absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-ink text-paper">{count}</span> : null}</button></div>;
  return <section aria-label="Background activity" className="fixed right-4 bottom-20 z-40 flex w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-lg border border-outline bg-elevation-3 shadow-xl sm:right-6 sm:bottom-24">
    <header className="flex items-center gap-2 border-b border-outline px-3 py-2.5"><Activity className="size-4 shrink-0" /><Text type="body-bold" className="min-w-0 flex-1">Activity</Text><Badge size="sm" tone={active ? "info" : "neutral"}>{active ? `${count} running` : "Up to date"}</Badge><IconButton size="sm" label={expanded ? "Collapse activity" : "Expand activity"} onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown /> : <ChevronUp />}</IconButton><IconButton size="sm" label="Minimize activity to an icon" onClick={() => setMinimized(true)}><Minus /></IconButton></header>
    {expanded ? <div className="max-h-[min(26rem,calc(100dvh-9rem))] overflow-y-auto p-3"><div className="grid gap-3">
      {uploads.batches.map((batch) => <div className="grid gap-2 rounded-md border border-outline bg-card p-3" key={batch.id}><div className="flex items-center gap-2"><UploadCloud className="size-4 shrink-0" /><div className="min-w-0 flex-1"><Text type="body" className="truncate">Uploading {batch.entries.length} {batch.entries.length === 1 ? "item" : "items"}</Text><Text type="caption" className="mt-0.5">{batch.entries.filter((entry) => entry.status === "complete").length} of {batch.entries.length} complete{batch.status === "failed" ? " · some failed" : ""}</Text></div></div><Meter label="Upload progress" part={totalProgress(batch.entries.reduce((sum, entry) => sum + entry.file.size * entry.progress, 0), batch.entries.reduce((sum, entry) => sum + entry.file.size, 0))} value={formatBytes(batch.entries.reduce((sum, entry) => sum + entry.file.size, 0))} /></div>)}
      {running.map((operation) => <Operation key={operation.id} operation={operation} cancel={() => void host.call("twodrive.operation.cancel", { operation_id: operation.id }).then(() => operations.refetch()).catch(problem)} />)}
      {!uploads.batches.length && !running.length ? <Text type="caption" className="p-2">No work is running. Completed operations remain available in Activity.</Text> : null}
      <div className="flex justify-end border-t border-outline pt-3"><Button variant="ghost" size="sm" onClick={() => void navigate("/operations")}>View all activity</Button></div>
    </div></div> : <div className="px-3 pb-3"><Text type="caption">{active ? "Background work is running. Expand for real progress." : "No background work is running."}</Text></div>}
  </section>;
}

function Operation({ operation, cancel }: { operation: OperationInfo; cancel(): void }) {
  return <div className="grid gap-2 rounded-md border border-outline bg-card p-3"><div className="flex items-center gap-2"><Activity className="size-4 shrink-0" /><div className="min-w-0 flex-1"><Text type="body" className="truncate capitalize">{operation.kind.replaceAll("_", " ")}</Text><Text type="caption" className="mt-0.5">{operation.done} of {operation.total} items</Text></div><IconButton size="sm" label="Cancel operation" onClick={cancel}><X /></IconButton></div><Meter label="Operation progress" part={totalProgress(operation.bytes_done, operation.bytes_total) ?? (operation.total ? operation.done / operation.total : undefined)} value={`${formatBytes(operation.bytes_done)} of ${formatBytes(operation.bytes_total)}`} /></div>;
}

export function OfflineNotice() { return <Alert tone="warning" layout="banner">You are offline. Uploads and changes are not queued.</Alert>; }

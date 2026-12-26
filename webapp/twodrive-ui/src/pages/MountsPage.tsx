import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, EmptyState, Page, Stack, Text } from "@twodb/blocks";
import { FolderCog, HardDrive, Plus, RefreshCw, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { useDrive, useActionError } from "../context.tsx";
import { formatBytes, formatDate } from "../domain.ts";
import { LoadingRows } from "../parts/Status.tsx";
import { MountDialog, RemoveMountDialog } from "../dialogs/MountDialogs.tsx";
import type { MountInfo } from "../api/twodrive.ts";

export function MountsPage() {
  const { host, start } = useDrive();
  const problem = useActionError();
  const query = useQuery({ queryKey: ["mounts", "twodrive.mounts.list"], queryFn: () => host.call("twodrive.mounts.list", {}) });
  const [editing, setEditing] = useState<MountInfo | "new" | null>(null);
  const [removing, setRemoving] = useState<MountInfo | null>(null);
  return <Page width="wide" padding="lg" className="td-page"><Stack gap="lg">
    <div className="td-page-heading"><div><Text variant="label">Server & NAS</Text><h1 className="td-page-title mt-2">Mount drives</h1><p className="td-page-description">Approved host folders made available to every workspace member. Read-only or read-write.</p></div>{start.can_admin_mounts ? <Button onClick={() => setEditing("new")}><Plus />Register mount</Button> : null}</div>
    <Alert tone="neutral">Mount storage is indexed, not copied into TwoDB S3. Read-write host changes are direct and have no TwoDrive trash or version history.</Alert>
    {query.error && !query.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void query.refetch() }}>{query.error instanceof Error ? query.error.message : "Mounts could not be read."}</Alert> : query.isPending ? <LoadingRows /> : query.data?.length ? <div className="grid gap-3">{query.data.map((mount) => <MountCard key={mount.id} mount={mount} onEdit={() => setEditing(mount)} onRemove={() => setRemoving(mount)} onRescan={() => void host.call("twodrive.mounts.rescan", { mount_id: mount.id }).then(() => query.refetch()).catch(problem)} />)}</div> : <EmptyState size="md" icon={<FolderCog />} title="No mounts registered" description={start.can_admin_mounts ? "Register an allow-listed host root to expose a server or NAS folder." : "A recently signed-in super admin who is also a workspace member can register approved host folders."} />}
    {editing ? <MountDialog mount={editing === "new" ? null : editing} onClose={() => { setEditing(null); void query.refetch(); }} /> : null}
    {removing ? <RemoveMountDialog mount={removing} onClose={() => { setRemoving(null); void query.refetch(); }} /> : null}
  </Stack></Page>;
}

function MountCard({ mount, onEdit, onRemove, onRescan }: { mount: MountInfo; onEdit(): void; onRemove(): void; onRescan(): void }) {
  return <section className="td-mount-card">
    <div className="td-mount-icon"><HardDrive /></div>
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2"><Text as="h2" variant="heading">{mount.drive.name}</Text><Badge tone={mount.mode === "ro" ? "warning" : "neutral"}>{mount.mode === "ro" ? "Read only" : "Read / write"}</Badge><Badge tone={mount.drive.state === "active" ? "success" : mount.drive.state === "removed" ? "danger" : "warning"}>{mount.drive.state}</Badge></div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted"><span>{formatBytes(mount.drive.bytes)} indexed</span><span>{mount.drive.files.toLocaleString()} files</span><span>Scans every {mount.scan_seconds}s</span><span>Last scan {formatDate(mount.last_scan_at)}</span></div>
      {mount.can_admin && mount.root ? <Text variant="caption" className="mt-2 block">Approved root: {mount.root}{mount.descendant ? ` / ${mount.descendant}` : ""}</Text> : null}
      {mount.error ? <Alert tone="warning" className="mt-3">{mount.error}</Alert> : null}
    </div>
    <div className="td-mount-actions">{mount.can_admin ? <><Button variant="secondary" size="compact" disabled={mount.drive.state === "removed"} onClick={onRescan}><RefreshCw />Rescan</Button><Button variant="secondary" size="compact" onClick={onEdit}><Settings2 />Configure</Button><Button variant="outlineDanger" size="compact" onClick={onRemove}><Trash2 />Remove</Button></> : <Text variant="caption">Workspace-visible mount</Text>}</div>
  </section>;
}

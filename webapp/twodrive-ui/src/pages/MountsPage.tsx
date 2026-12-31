import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, CardContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, IconButton, KVField, Page, Stack, Text } from "@twodb/blocks";
import { Ellipsis, Plus, RefreshCw, Server, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useDrive, useActionError } from "../context.tsx";
import { formatBytes, formatDate } from "../domain.ts";
import { LoadingRows } from "../parts/Status.tsx";
import { MountDialog, RemoveMountDialog } from "../dialogs/MountDialogs.tsx";
import type { MountInfo } from "../api/twodrive.ts";

/** Live approved-host administration; ordinary file browsing stays outside this screen. */
export function MountsPage() {
  const { host, start } = useDrive();
  const navigate = useNavigate();
  const problem = useActionError();
  const query = useQuery({ queryKey: ["mounts", "twodrive.mounts.list"], queryFn: () => host.call("twodrive.mounts.list", {}), refetchInterval: (current) => current.state.data?.some((mount) => mount.drive.state === "indexing") ? 2000 : false });
  const [editing, setEditing] = useState<MountInfo | "new" | null>(null);
  const [removing, setRemoving] = useState<MountInfo | null>(null);
  return <Page width="wide" padding="lg" className="td-page"><div className="mx-auto max-w-5xl"><Stack gap="lg">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><Text as="h1" type="heading-3">Mounts</Text><Text type="body-muted" className="mt-2">Server and NAS folders available to your workspace.</Text></div>{start.can_admin_mounts ? <Button size="md" onClick={() => setEditing("new")}><Plus />Register mount</Button> : null}</div>
    {query.error && !query.data ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void query.refetch() }}>Mounts could not be read.</Alert> : query.isPending ? <LoadingRows /> : query.data?.length ? <Card><CardContent className="p-0"><div className="divide-y divide-outline">{query.data.map((mount) => <MountRow key={mount.id} mount={mount} open={() => void navigate(`/d/${mount.drive.id}`)} rescan={() => void host.call("twodrive.mounts.rescan", { mount_id: mount.id }).then(() => query.refetch()).catch(problem)} edit={() => setEditing(mount)} remove={() => setRemoving(mount)} />)}</div></CardContent></Card> : <EmptyState size="md" icon={<Server />} title="No mounts registered" description={start.can_admin_mounts ? "Register an approved host root to expose a server or NAS folder." : "A recently signed-in super admin who is also a workspace member can register approved host folders."} action={start.can_admin_mounts ? <Button onClick={() => setEditing("new")}><Plus />Register mount</Button> : undefined} />}
    {editing ? <MountDialog mount={editing === "new" ? null : editing} onClose={() => { setEditing(null); void query.refetch(); }} /> : null}
    {removing ? <RemoveMountDialog mount={removing} onClose={() => { setRemoving(null); void query.refetch(); }} /> : null}
  </Stack></div></Page>;
}

function MountRow({ mount, open, rescan, edit, remove }: { mount: MountInfo; open(): void; rescan(): void; edit(): void; remove(): void }) {
  const active = mount.drive.state === "active";
  return <section className="p-4 sm:p-5" aria-label={mount.drive.name}><div className="flex flex-wrap items-center gap-3"><span className="typ-body grid size-10 shrink-0 place-items-center rounded-md bg-elevation-3"><Server /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><Text as="h2" type="heading-5">{mount.drive.name}</Text><Badge tone="neutral" size="sm">{mount.mode === "ro" ? "Read only" : "Read / write"}</Badge><span className="inline-flex items-center" role="img" aria-label={mount.drive.state} title={mount.drive.state}><span className={`size-2 rounded-full ${active ? "bg-success" : "animate-pulse bg-info motion-reduce:animate-none"}`} /></span></div>{mount.can_admin && mount.root ? <Text type="caption" className="mt-1">Approved root · {mount.root}{mount.descendant ? ` / ${mount.descendant}` : ""}</Text> : null}</div><DropdownMenu><DropdownMenuTrigger asChild><IconButton label={`Actions for ${mount.drive.name}`}><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={open}>Open drive</DropdownMenuItem>{mount.can_admin ? <><DropdownMenuItem onSelect={rescan}><RefreshCw />Rescan now</DropdownMenuItem><DropdownMenuItem onSelect={edit}><Settings2 />Mount settings</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={remove}><Trash2 />Remove mount</DropdownMenuItem></> : null}</DropdownMenuContent></DropdownMenu></div>
    <div className="mt-4 grid gap-x-6 gap-y-3 border-t border-outline pt-4 sm:grid-cols-2 lg:grid-cols-4"><KVField name="Indexed" value={formatBytes(mount.drive.bytes)} /><KVField name="Files" value={mount.drive.files.toLocaleString()} /><KVField name="Last scan" value={formatDate(mount.last_scan_at)} /><KVField name="Schedule" value={`Every ${Math.max(60, mount.scan_seconds) / 60} minutes`} /></div>{mount.error ? <Alert tone="warning" className="mt-4">{mount.error}</Alert> : null}
  </section>;
}

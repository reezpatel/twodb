import { Ellipsis, Plus, RefreshCw, Server, Settings2, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardContent, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, IconButton, KVField, Stack, Text } from "../../src";
import type { ScreenProps } from "./types";
import { MainPage } from "./Shell";

const mounts = [
  { id: "media", name: "Media archive", mode: "Read only", state: "Connected", root: "media / launch-assets", size: "184.2 GB", files: "12,841", scan: "2 minutes ago", every: "Every 5 minutes" },
  { id: "studio", name: "Studio NAS", mode: "Read / write", state: "Indexing", root: "nas / studio", size: "92.8 GB", files: "4,092", scan: "Scan in progress", every: "Every 5 minutes" },
];

/** Approved server folders, with administration kept out of the ordinary file browser. */
export function MountsPage(props: ScreenProps) {
  return <MainPage><div className="mx-auto max-w-5xl"><Stack gap="lg">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><Text as="h1" type="heading-3">Mounts</Text><Text type="body-muted" className="mt-2">Server and NAS folders available to your workspace.</Text></div><Button size="md" onClick={() => props.change({ dialog: "mount" })}><Plus />Register mount</Button></div>
    {props.state === "empty" ? <EmptyState size="md" icon={<Server />} title="No mounts registered" description="Register an approved server or NAS folder to make it available to the workspace." action={<Button onClick={() => props.change({ dialog: "mount" })}><Plus />Register mount</Button>} /> : <>
      <Card><CardContent className="p-0"><div className="divide-y divide-outline">{mounts.map((mount) => <section className="p-4 sm:p-5" key={mount.id} aria-label={mount.name}>
        <div className="flex flex-wrap items-center gap-3"><span className="typ-body grid size-10 shrink-0 place-items-center rounded-md bg-elevation-3"><Server /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><Text as="h2" type="heading-5">{mount.name}</Text><Badge tone="neutral" size="sm">{mount.mode}</Badge><span className="inline-flex items-center" role="img" aria-label={mount.state} title={mount.state}><span className={`size-2 rounded-full ${mount.state === "Connected" ? "bg-success" : "animate-pulse bg-info motion-reduce:animate-none"}`} /></span></div><Text type="caption" className="mt-1">Approved root · {mount.root}</Text></div><DropdownMenu><DropdownMenuTrigger asChild><IconButton label={`Actions for ${mount.name}`}><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => props.toast(`A new scan of ${mount.name} was queued.`, "info")}><RefreshCw />Rescan now</DropdownMenuItem><DropdownMenuItem onSelect={() => props.change({ dialog: "mount-edit", item: mount.id })}><Settings2 />Mount settings</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => props.change({ dialog: "mount-remove", item: mount.id })}><Trash2 />Remove mount</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
        <div className="mt-4 grid gap-x-6 gap-y-3 border-t border-outline pt-4 sm:grid-cols-2 lg:grid-cols-4"><KVField name="Indexed" value={mount.size} /><KVField name="Files" value={mount.files} /><KVField name="Last scan" value={mount.scan} /><KVField name="Schedule" value={mount.every} /></div>
      </section>)}</div></CardContent></Card>

    </>}
  </Stack></div></MainPage>;
}

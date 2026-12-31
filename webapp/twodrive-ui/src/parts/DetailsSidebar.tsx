import { useQuery } from "@tanstack/react-query";
import { useToasts } from "@twodb/app-kit";
import { Alert, Avatar, Button, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, KVField, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { Archive, Copy, Ellipsis, FolderInput, Globe2, Plus, RefreshCw, Share2, ShieldCheck, Star, Trash2, X } from "lucide-react";
import { useDrive, useActionError } from "../context.tsx";
import { formatBytes, formatDate } from "../domain.ts";
import { useNodeActions } from "../hooks/actions.ts";
import { kindLabel } from "./NodeIcon.tsx";
import { useMembers } from "../hooks/nodes.ts";
import type { NodeInfo } from "../api/twodrive.ts";

/** A live companion to the selected row. It shows data and actions, never a second preview. */
export function DetailsSidebar({ nodeId, onClose }: { nodeId: string | null; onClose(): void }) {
  const large = useLargeViewport();
  const { host, drive, setDialog } = useDrive();
  const actions = useNodeActions();
  const problem = useActionError();
  const { toast } = useToasts();
  const detail = useQuery({ queryKey: ["nodes", "detail", nodeId], queryFn: () => host.call("twodrive.nodes.get", { node_id: nodeId! }), enabled: !!nodeId });
  const node = detail.data?.node;
  const currentDrive = drive(node?.drive_id);
  const editable = !!node && !!currentDrive && !currentDrive.read_only && node.role !== "view";
  const trashed = !!node?.trashed_at;
  const mounted = currentDrive?.kind === "mount";
  const shares = useQuery({ queryKey: ["nodes", "effective", nodeId], queryFn: () => host.call("twodrive.shares.effective", { node_id: nodeId! }), enabled: editable && !trashed && !mounted });
  const links = useQuery({ queryKey: ["nodes", "public", nodeId], queryFn: () => host.call("twodrive.public_links.list", { node_id: nodeId! }), enabled: editable && !trashed });
  const members = useMembers();
  if (!nodeId) return null;
  const run = (work: Promise<unknown>, done: string) => void work.then(() => toast(done)).catch(problem);
  const activeLinks = links.data?.filter((link) => !link.revoked_at && (!link.expires_at || link.expires_at > Date.now())) ?? [];
  return <Drawer open onOpenChange={(open) => !open && onClose()} mode={large ? "push" : "overlay"} side="right" size={336} title={node?.name ?? "Item details"} description="File details" variant="flush">
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 p-4"><Text type="body-bold" className="min-w-0 flex-1 truncate" title={node?.name}>{node?.name ?? "Item details"}</Text>{node ? <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="File actions"><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end">
        {trashed ? <>
          <DropdownMenuItem onSelect={() => setDialog({ kind: "restore", nodes: [node] })}><FolderInput />Restore</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", nodes: [node], permanent: true, mounted: false })}><Trash2 />Delete permanently</DropdownMenuItem>
        </> : <>
          {node.kind === "file" ? <DropdownMenuItem onSelect={() => setDialog({ kind: "preview", node })}>Preview</DropdownMenuItem> : null}
          {node.kind === "file" ? <DropdownMenuItem onSelect={() => run(actions.download(node), "Download started.")}>Download</DropdownMenuItem> : null}
          <DropdownMenuItem onSelect={() => setDialog({ kind: "archive", nodes: [node] })}><Archive />Download as ZIP</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(actions.star(node), node.starred ? "Removed from Starred." : "Added to Starred.")}><Star />{node.starred ? "Remove star" : "Add star"}</DropdownMenuItem>
          {editable ? <DropdownMenuItem onSelect={() => setDialog({ kind: "share", node })}><Share2 />Share & links</DropdownMenuItem> : null}
          {editable && node.kind === "file" ? <DropdownMenuItem onSelect={() => setDialog({ kind: "replace", node })}><RefreshCw />Replace content</DropdownMenuItem> : null}
          {editable ? <DropdownMenuItem onSelect={() => setDialog({ kind: "transfer", nodes: [node], mode: "move" })}><FolderInput />Move to</DropdownMenuItem> : null}
          <DropdownMenuItem disabled={mounted && currentDrive?.read_only} onSelect={() => setDialog({ kind: "transfer", nodes: [node], mode: "copy" })}><Copy />Copy to</DropdownMenuItem>
          {editable ? <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", nodes: [node], permanent: mounted, mounted })}><Trash2 />{mounted ? "Delete permanently" : "Move to trash"}</DropdownMenuItem> : null}
        </>}
      </DropdownMenuContent></DropdownMenu> : null}<IconButton label="Close details" onClick={onClose}><X /></IconButton></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5"><Stack gap="sm">
        {detail.isPending ? <Text type="caption">Loading details…</Text> : detail.error ? <Alert tone="danger" action={{ label: "Try again", onClick: () => void detail.refetch() }}>This item could not be read.</Alert> : node ? <>
          <div className="grid gap-3 border-b border-outline pb-4"><KVField name="Kind" value={kindLabel(node)} /><KVField name="Size" value={node.kind === "folder" ? "Folder" : formatBytes(node.size)} />{currentDrive?.name || node.drive_name ? <KVField name="Location" value={currentDrive?.name ?? node.drive_name!} /> : null}<KVField name="Modified" value={formatDate(node.updated_at)} /><KVField name="Access" value={node.role === "view" ? "Viewer" : node.role === "edit" ? "Editor" : "Manager"} /><KVField name="File type" value={node.kind === "folder" ? "Folder" : node.mime || "Unknown"} /></div>
          {trashed ? <Alert tone="neutral">Restore this item to manage access or open a preview.</Alert> : <Access node={node} shares={shares.data?.entries} members={members.data ?? []} publicLink={activeLinks.length > 0} onShare={editable ? () => setDialog({ kind: "share", node }) : undefined} />}
        </> : null}
      </Stack></div>
    </div>
  </Drawer>;
}

function Access({ node, shares, members, publicLink, onShare }: { node: NodeInfo; shares?: { user_id: string; role: string; source: string }[]; members: { user: string; name: string }[]; publicLink: boolean; onShare?(): void }) {
  const { me } = useDrive();
  const people = shares?.filter((share) => share.user_id !== me.user) ?? [];
  const name = (id: string) => members.find((member) => member.user === id)?.name;
  return <section aria-labelledby="twodrive-access"><Stack gap="sm"><div className="flex items-center justify-between gap-3"><Text as="h3" id="twodrive-access" type="heading-6">Access</Text>{onShare ? <IconButton label="Add people" size="sm" onClick={onShare}><Plus /></IconButton> : null}</div>
    <div className="flex flex-wrap items-center gap-2" role="list" aria-label="People with access"><span role="listitem" title="You"><Avatar name={me.name} size="md" /></span>{people.map((share) => <span role="listitem" title={`${name(share.user_id) ?? "Workspace member"} · ${share.source === "self" ? share.role : "Inherited access"}`} key={`${share.user_id}-${share.source}`}><Avatar name={name(share.user_id) ?? "Workspace member"} size="md" /></span>)}{publicLink || node.shared ? <span className="typ-body ml-1 inline-flex size-8 items-center justify-center rounded-full border border-outline bg-elevation-3" role="img" aria-label="Shared" title="Shared"><Globe2 className="size-4" /></span> : null}</div>
    {onShare ? <Button variant="ghost" size="sm" align="start" onClick={onShare}><ShieldCheck />Manage access and links</Button> : <Text type="caption">Your {node.role === "view" ? "viewer" : "editor"} access is managed by the item’s owner or an editor.</Text>}
  </Stack></section>;
}

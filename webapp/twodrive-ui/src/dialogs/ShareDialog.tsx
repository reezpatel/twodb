import type { PublicLinkCreated } from "../domain.ts";
import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, CopyField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, IconButton, Select } from "@twodb/blocks";
import { Globe2, Link2, Plus, ShieldCheck, Trash2, UserRound, Users } from "lucide-react";
import { useState } from "react";
import { useDrive, useActionError } from "../context.tsx";
import { formatDate, publicExpiry, publicLinkState } from "../domain.ts";
import { useMembers } from "../hooks/nodes.ts";
import { LoadingRows } from "../parts/Status.tsx";
import type { NodeInfo, ShareRole } from "../api/twodrive.ts";

export function ShareDialog({ node, onClose }: { node: NodeInfo; onClose(): void }) {
  const { host, drive } = useDrive();
  const problem = useActionError();
  const members = useMembers();
  const shares = useQuery({ queryKey: ["nodes", "shares", node.id], queryFn: () => host.call("twodrive.shares.list", { node_id: node.id }) });
  const links = useQuery({ queryKey: ["nodes", "public", node.id], queryFn: () => host.call("twodrive.public_links.list", { node_id: node.id }) });
  const [memberId, setMemberId] = useState("");
  const [role, setRole] = useState<ShareRole>("view");
  const [expiry, setExpiry] = useState("30");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<PublicLinkCreated | null>(null);
  const [section, setSection] = useState<"members" | "links">("members");
  const mounted = drive(node.drive_id)?.kind === "mount";
  const refresh = async () => { await Promise.all([shares.refetch(), links.refetch()]); };
  const run = async (work: () => Promise<unknown>) => { setBusy(true); try { await work(); await refresh(); } catch (error) { problem(error); } finally { setBusy(false); } };
  const activeMembers = (members.data ?? []).filter((member) => !member.disabled);
  const used = new Set(shares.data?.items.filter((share) => !share.inherited).map((share) => share.user_id) ?? []);
  const choices = activeMembers.filter((member) => !used.has(member.user));
  const createdAddress = created ? new URL(created.url, host.server ?? window.location.origin).href : "";
  return <Dialog open onOpenChange={(open) => !open && onClose()}><DialogContent size="xl" scroll="body">
    <DialogHeader><DialogTitle>Share “{node.name}”</DialogTitle><DialogDescription>{node.kind === "folder" ? "A folder grant applies to its current subtree. Moving it keeps grants attached to the item." : "Manage viewer/editor access and independent read-only public links."}</DialogDescription></DialogHeader>
    <div className="td-share-tabs" role="tablist" aria-label="Sharing sections"><button role="tab" aria-selected={section === "members"} onClick={() => setSection("members")}><Users />Workspace members</button><button role="tab" aria-selected={section === "links"} onClick={() => setSection("links")}><Globe2 />Public links{links.data?.filter((link) => publicLinkState(link) === "active").length ? <Badge size="sm">{links.data.filter((link) => publicLinkState(link) === "active").length}</Badge> : null}</button></div>
    {section === "members" ? <div role="tabpanel" className="grid gap-4">
      {mounted ? <Alert tone="neutral">Mount member shares are managed by mount-wide workspace access. Per-item member grants are not supported.</Alert> : <>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto] sm:items-end"><Field label="Active workspace member" htmlFor="share-member"><Select id="share-member" value={memberId} onValueChange={setMemberId} options={choices.map((member) => ({ value: member.user, label: member.name }))} placeholder="Choose a person" searchable disabled={!choices.length || busy} /></Field><Field label="Access" htmlFor="share-role"><Select id="share-role" value={role} onValueChange={(value) => setRole(value as ShareRole)} options={[{ value: "view", label: "Viewer" }, { value: "edit", label: "Editor" }]} /></Field><Button disabled={!memberId || busy || shares.data?.can_manage === false} onClick={() => void run(() => host.call("twodrive.shares.set", { node_id: node.id, user_id: memberId, role }))}><Plus />Add</Button></div>
        {shares.isPending || members.isPending ? <LoadingRows /> : shares.error ? <Alert tone="danger">{shares.error instanceof Error ? shares.error.message : "Shares could not be read."}</Alert> : <div className="td-share-list">{shares.data?.items.length ? shares.data.items.map((share) => <div key={`${share.user_id}-${share.source_node_id ?? "direct"}`} className="td-share-row"><UserRound aria-hidden /><div className="min-w-0 flex-1"><strong>{share.user_name}</strong><small>{share.inherited ? "Inherited from an ancestor" : "Direct grant"}</small></div><Select aria-label={`Access for ${share.user_name}`} value={share.role} onValueChange={(value) => void run(() => host.call("twodrive.shares.set", { node_id: node.id, user_id: share.user_id, role: value as ShareRole }))} options={[{ value: "view", label: "Viewer" }, { value: "edit", label: "Editor" }]} disabled={share.inherited || busy || shares.data?.can_manage === false} span="sm" /><IconButton label={`Remove ${share.user_name}’s direct share`} variant="danger" size="lg" disabled={share.inherited || busy || shares.data?.can_manage === false} onClick={() => void run(() => host.call("twodrive.shares.remove", { node_id: node.id, user_id: share.user_id }))}><Trash2 /></IconButton></div>) : <div className="td-share-empty"><ShieldCheck /><p>No individual member shares yet. This item follows its drive and ancestor permissions.</p></div>}</div>}
        <Alert tone="neutral">Editors can also manage sharing. The strongest applicable grant wins; removing an ancestor grant immediately affects inherited access.</Alert>
      </>}
    </div> : <div role="tabpanel" className="grid gap-4">
      {created ? <Alert tone="success" title="Copy this link now"><CopyField value={createdAddress} label="New public link" /><span className="mt-2 block text-xs">The token cannot be recovered later. Closing this dialog keeps only link metadata.</span></Alert> : null}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"><Field label="Link expiry" htmlFor="link-expiry" hint="No expiry, or 1–90 days. Links are always read-only."><Select id="link-expiry" value={expiry} onValueChange={setExpiry} options={[{ value: "never", label: "No expiry" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days (maximum)" }]} /></Field><Button disabled={busy} onClick={() => void run(async () => { const result = await host.call("twodrive.public_links.create", { node_id: node.id, expires_at: publicExpiry(expiry === "never" ? null : Number(expiry)) }); setCreated(result); })}><Link2 />Create read-only link</Button></div>
      {node.kind === "folder" ? <Alert tone="neutral">A folder link exposes its current subtree: new children appear and children moved out disappear. Visitors cannot upload or change anything.</Alert> : null}
      {links.isPending ? <LoadingRows /> : links.error ? <Alert tone="danger">{links.error instanceof Error ? links.error.message : "Links could not be read."}</Alert> : <div className="td-share-list">{links.data?.length ? links.data.map((link) => { const state = publicLinkState(link); return <div key={link.id} className="td-share-row"><Link2 aria-hidden /><div className="min-w-0 flex-1"><strong>{state === "active" ? "Active read-only link" : `${state} link`}</strong><small>Created {formatDate(link.created_at)} by {link.creator_name} · {link.expires_at ? `Expires ${formatDate(link.expires_at)}` : "No expiry"}</small></div><Badge tone={state === "active" ? "success" : "neutral"} size="sm">{state}</Badge><Button variant="outlineDanger" size="compact" disabled={state !== "active" || busy} onClick={() => void run(() => host.call("twodrive.public_links.revoke", { link_id: link.id }))}>Revoke</Button></div>; }) : <div className="td-share-empty"><Globe2 /><p>No public links. Member access is unchanged by link creation.</p></div>}</div>}
      <Alert tone="neutral">Any current editor can revoke a link, including one created by someone whose member share was later removed. Removing that member share does not automatically revoke their existing public links.</Alert>
    </div>}
    <DialogFooter><Button variant="secondary" onClick={onClose}>Done</Button></DialogFooter>
  </DialogContent></Dialog>;
}

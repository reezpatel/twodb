import { Alert, Button, Card, CardContent, CardHeader, CardTitle, CopyField, Field, Input, Select, Stack, Text } from "@twodb/blocks";
import { messageOf } from "@twodb/app-kit";
import { ArrowRightLeft, Ban, CalendarDays, CheckCircle2, Globe2, HardDrive, LockKeyhole, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { usePublish } from "../context.tsx";
import { useRefresh } from "../hooks.ts";
import { date } from "../presentation.ts";
import { ConfirmDialog, FormGrid, PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { Loading, Problem, StatusBadge } from "../parts/Status.tsx";
import type { SiteScreenProps } from "./props.ts";

const PAGE_LABEL = "Site settings";

export function SettingsPage({ ref, siteQuery }: SiteScreenProps) {
  const { client, me, spaces, base } = usePublish();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [moveOpen, setMoveOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  if (!siteQuery.data) return siteQuery.error ? <Problem error={siteQuery.error} retry={() => void siteQuery.refetch()} /> : <Loading label="Loading site settings…" />;
  const site = siteQuery.data;
  const run = async (work: () => Promise<unknown>, after?: () => void) => {
    setBusy(true); setError(undefined);
    try { await work(); await refresh(); after?.(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const rename = () => run(async () => {
    await client.sites.rename({ ...ref, name: name.trim(), expected_revision: site.site.route_revision });
    setRenaming(false); await siteQuery.refetch();
  });
  const move = () => run(async () => {
    await client.sites.moveSpace({ ...ref, target_space: target, expected_revision: site.site.route_revision });
    setMoveOpen(false);
    // A moved site requires the target space in scope; do not keep issuing source-space calls.
    if (spaces.some((s) => s.id === target)) navigate(`${base}/sites/${site.site.id}?space=${encodeURIComponent(target)}`, { replace: true });
    else navigate(base || "/", { replace: true });
  });
  const toggle = () => run(async () => {
    await client.sites.setEnabled({ ...ref, enabled: site.site.status !== "active", expected_revision: site.site.route_revision });
    setStatusOpen(false);
  });
  const remove = () => run(async () => {
    await client.sites.delete({ ...ref, name: typed, expected_revision: site.site.route_revision });
    setDeleteOpen(false); setTyped(""); await siteQuery.refetch();
  });
  const retry = () => run(async () => { await client.sites.retryCleanup(ref); navigate(base || "/", { replace: true }); });
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader title="Site settings" description="Ownership boundaries, immutable addressing and deliberate lifecycle actions. Server permission checks apply to browser and API callers alike." />
      {error ? <Alert tone="danger" icon title="Settings were not changed">{messageOf(error)}</Alert> : null}
      {!me.is_owner ? <Alert tone="neutral" icon title="Owner-only lifecycle controls">You can inspect this site and deploy as a workspace member. Moving, disabling, deleting and custom-domain changes require the workspace owner.</Alert> : null}
      {site.site.suspended ? <Alert tone="danger" icon title="Suspended by a server operator">Re-enabling cannot clear suspension. Contact the installation operator.</Alert> : null}
      {site.site.deleting_error ? <Alert tone="danger" icon title="Cleanup needs attention" action={me.is_owner ? { label: "Retry cleanup", onClick: () => void retry() } : undefined}>{site.site.deleting_error} The site is not presented as deleted while cleanup is incomplete.</Alert> : null}
      <Card className="min-w-0"><CardHeader><Stack direction="row" justify="between" align="center"><CardTitle>Site identity</CardTitle><Button variant="secondary" size="sm" disabled={site.site.status === "deleting"} onClick={() => { setName(site.site.name); setRenaming(true); }}>Rename</Button></Stack></CardHeader><CardContent><FormGrid><Info icon={<Globe2 />} label="Built-in hostname" value={site.site.default_hostname} hint="Immutable slug and globally claimed address" /><Info icon={<HardDrive />} label="Required space" value={site.space_name} hint="Exactly one; no files are duplicated between spaces" /><Info icon={<CalendarDays />} label="Created" value={date(site.site.created_at)} hint={`Site id ${site.site.id}`} /><Info icon={<CheckCircle2 />} label="Lifecycle" value={site.site.status} hint={`Route revision ${site.site.route_revision} · config revision ${site.site.config_revision}`} /></FormGrid></CardContent></Card>
      <Card className="min-w-0"><CardHeader><CardTitle>Current public state</CardTitle></CardHeader><CardContent><Stack gap="md"><Stack direction="row" gap="sm" align="center"><StatusBadge status={site.site.status} /><Text>{site.site.status === "active" ? "Routes serve when a release is live." : "Built-in and custom public URLs are offline."}</Text></Stack><CopyField label="Built-in live URL" value={`https://${site.site.default_hostname}`} /><Text variant="hint">Disabling does not delete releases, previews, custom domains or storage. Re-enable validates routing but never clears an operator suspension.</Text></Stack></CardContent></Card>
      <Card className="min-w-0"><CardHeader><CardTitle>Owner actions</CardTitle></CardHeader><CardContent><Stack gap="lg">
        <Action icon={<ArrowRightLeft />} title="Move to another space" description="Atomically replace this site's one space link. Files, releases and channels move without re-uploading. Both spaces must be selected." action={<Button variant="secondary" disabled={!me.is_owner || site.site.status === "deleting"} onClick={() => { setTarget(spaces.find((s) => s.id !== site.site.space)?.id ?? ""); setMoveOpen(true); }}>Move site</Button>} />
        <Action icon={<Ban />} title={site.site.status === "active" ? "Disable public site" : "Re-enable public site"} description={site.site.status === "active" ? "Take every built-in, preview and custom URL offline without deleting releases." : "Restore routing after validation. Public URLs serve only if their channels still have ready releases."} action={<Button variant={site.site.status === "active" ? "outlineWarning" : "secondary"} disabled={!me.is_owner || site.site.status === "deleting" || site.site.suspended} onClick={() => setStatusOpen(true)}>{site.site.status === "active" ? "Disable site" : "Re-enable site"}</Button>} />
        <Action icon={<Trash2 />} title="Delete site permanently" description="Take all URLs offline, release hostname/domain claims and begin retention grace and garbage collection. This cannot be undone." action={<Button variant="outlineDanger" disabled={!me.is_owner || site.site.status === "deleting"} onClick={() => setDeleteOpen(true)}>Delete site</Button>} />
      </Stack></CardContent></Card>
      {!me.is_owner ? <Stack direction="row" gap="sm" align="center"><LockKeyhole /><Text variant="hint">Controls are disabled here for clarity; the server independently rejects non-owner and non-interactive attempts.</Text></Stack> : null}
    {renaming ? <ConfirmDialog open onOpenChange={setRenaming} title="Rename display name" description="This changes only the management label. The immutable slug, built-in hostname and public URLs stay the same." confirmLabel="Rename site" busy={busy} confirmDisabled={!name.trim()} onConfirm={() => void rename()}><Field label="Display name"><Input value={name} onChange={(event) => setName(event.target.value)} autoFocus /></Field></ConfirmDialog> : null}
    {moveOpen ? <ConfirmDialog open onOpenChange={setMoveOpen} title={`Move ${site.site.name} to another space?`} description="Select exactly one destination. No deployment or file copy is needed, but future operations will use the new space scope." confirmLabel="Move site" busy={busy} confirmDisabled={!target} onConfirm={() => void move()}><Field label="Destination space" hint="Only currently selected spaces are shown. Select the destination in workspace controls first if it is absent."><Select value={target} onValueChange={setTarget} options={spaces.filter((s) => s.id !== site.site.space).map((s) => ({ value: s.id, label: s.name }))} /></Field>{!spaces.some((s) => s.id !== site.site.space) ? <Alert tone="warning">Select another destination space in the workspace controls before moving this site.</Alert> : null}<Alert tone="info" icon>Route revision {site.site.route_revision} is checked. The built-in hostname does not change.</Alert></ConfirmDialog> : null}
    {statusOpen ? <ConfirmDialog open onOpenChange={setStatusOpen} title={site.site.status === "active" ? `Disable ${site.site.name}?` : `Re-enable ${site.site.name}?`} description={site.site.status === "active" ? "All public addresses go offline. Stored releases and configuration remain available for later re-enable." : "Routing returns after server validation, using the current channel targets."} confirmLabel={site.site.status === "active" ? "Disable public site" : "Re-enable site"} danger={site.site.status === "active"} busy={busy} onConfirm={() => void toggle()} /> : null}
    {deleteOpen ? <ConfirmDialog open onOpenChange={setDeleteOpen} title={`Delete ${site.site.name} permanently?`} description="All public routes are taken offline first. Host claims and custom domains are released, then immutable files enter retention cleanup." confirmLabel="Delete site permanently" danger busy={busy} confirmDisabled={typed !== site.site.name} onConfirm={() => void remove()}><Alert tone="danger" icon title={`This affects ${site.hosts.length} addresses and ${site.release_count} retained releases`}>Type the exact display name to confirm. Deletion progress is durable and may need cleanup retry; the UI will not claim completion early.</Alert><Field label={`Type “${site.site.name}”`}><Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></Field></ConfirmDialog> : null}
  </PublishPage>;
}

function Info({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) { return <Stack direction="row" gap="md"><Text variant="muted">{icon}</Text><Stack gap="xs"><Text variant="hint">{label}</Text><Text>{value}</Text><Text variant="hint">{hint}</Text></Stack></Stack>; }
function Action({ icon, title, description, action }: { icon: React.ReactNode; title: string; description: string; action: React.ReactNode }) { return <Stack direction="row" justify="between" align="center" wrap gap="md"><Stack direction="row" gap="md"><Text variant="muted">{icon}</Text><Stack gap="xs"><Text variant="heading">{title}</Text><Text variant="muted">{description}</Text></Stack></Stack>{action}</Stack>; }

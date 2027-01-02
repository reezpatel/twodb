import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Badge, Button, Card, CardContent, Field, FormDialog, KeeperConflictComparison, Page, PageHeader, Select, Stack, Switch, Text } from "@twodb/blocks";
import { AlertTriangle, Check, Globe2, CloudCog, Laptop, Link2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { useKeeper } from "../context.tsx";
import { fullTime, relativeTime } from "../domain.ts";
import { useProfiles, useRefresh } from "../hooks.ts";
import type { BrowserIssueRow, ProfileId, RootChoice } from "../types.ts";
import { ProblemPage } from "../parts/Status.tsx";

export function ProfilesPage({ embedded = false }: { embedded?: boolean }) {
  const { profileId } = useParams();
  const result = useProfiles();
  const { data } = useKeeper();
  const refresh = useRefresh();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const [selected, setSelected] = useState<ProfileId | null>((profileId as ProfileId | undefined) ?? null);
  const [roots, setRoots] = useState<RootChoice[]>([]);
  const [issue, setIssue] = useState<BrowserIssueRow | null>(null);
  const [choice, setChoice] = useState("retry");
  const [revoking, setRevoking] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const profiles = result.data?.profiles ?? [];
  const current = profiles.find((p) => p.id === selected) ?? (!selected ? profiles[0] : undefined);
  useEffect(() => { if (profileId) setSelected(profileId as ProfileId); }, [profileId]);
  useEffect(() => { if (current && result.data) setRoots(result.data.roots.filter((r) => r.profile_id === current.id).map((r) => ({ chrome_id: r.root_chrome_id, path: r.root_path, enabled: r.enabled }))); }, [current?.id, result.data]);
  if (result.error && !result.data) return <ProblemPage error={result.error} retry={() => void result.refetch()} />;
  const openIssues = result.data?.issues.filter((i) => i.profile_id === current?.id && i.state === "open") ?? [];
  const saveRoots = async () => {
    if (!current) return;
    setBusy(true); setError("");
    try { const reply = await data.saveRoots(current.id, roots); await refresh(); toast(reply.reconcile_required ? "Root selection saved. Full reconciliation is required; it is not complete yet." : "Root selection saved."); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const resolve = async () => {
    if (!issue) return;
    setBusy(true); setError("");
    try { const reply = await data.resolveIssue(issue.id, choice as "retry"); await refresh(); toast(choice === "dismiss" ? "Issue dismissed; both retained versions remain untouched." : reply.reconcile_required ? "Choice accepted; full reconciliation is still required." : "Issue resolution accepted."); setIssue(null); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  const revoke = async () => {
    if (!current) return;
    setBusy(true); setError("");
    try { await data.revokeProfile(current.id); await refresh(); toast("Profile revoked. The hub credential is no longer allowed to sync."); setRevoking(false); }
    catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  };
  return (
    <Page as={embedded ? "div" : "main"} width="wide" padding={embedded ? "md" : "lg"} className="mx-auto">
      {embedded ? <div className="mb-4 flex justify-end"><Button variant="outline" onClick={() => setPairing(true)}><Plus /> Pair a profile</Button></div> : <PageHeader title="Chrome profiles" description="Two-way sync of selected roots, with durable profile-local mappings and explicit reconciliation." actions={<Button variant="outline" onClick={() => setPairing(true)}><Plus /> Pair a profile</Button>} />}
      {error && !issue ? <Alert tone="danger" className="mb-4" title="Browser sync was not changed">{error}</Alert> : null}
      {result.isPending ? <Text role="status" variant="muted">Loading Chrome profiles and issues…</Text> : <div className="grid min-w-0 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Stack gap="sm">
          <Card><CardContent className="p-2"><nav aria-label="Chrome profiles"><ul className="grid gap-1">{profiles.map((profile) => <li key={profile.id}><button type="button" aria-current={current?.id === profile.id ? "page" : undefined} onClick={() => { setSelected(profile.id); navigate(embedded ? `/settings/chrome/${profile.id}` : `/profiles/${profile.id}`); }} className={`w-full rounded-md p-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-ion-deep ${current?.id === profile.id ? "bg-ink/10" : "hover:bg-stone"}`}><Stack direction="row" gap="sm" align="center"><Laptop className="size-4 shrink-0 text-ink-muted" /><Text type="body-bold" truncate grow>{profile.name}</Text></Stack><Text variant="tiny" className="mt-1">{profile.revoked_at ? "Revoked" : `${relativeTime(profile.last_seen_at)} · ${result.data?.issues.filter((i) => i.profile_id === profile.id && i.state === "open").length ?? 0} open issues`}</Text></button></li>)}</ul></nav>{!profiles.length ? <Text variant="muted" className="p-3">No paired Chrome profiles.</Text> : null}</CardContent></Card>
          <Card><CardContent><Text variant="caption">Pairing uses the hub’s limited-device flow. Keeper never invents or stores a browser bearer token in these rows.</Text></CardContent></Card>
        </Stack>
        {current ? <Stack gap="md">
          <Card><CardContent className="p-5"><Stack direction="row" align="start" justify="between" gap="md" wrap><Stack direction="row" gap="md" align="start"><span className="flex size-11 items-center justify-center rounded-[10px] border border-outline bg-paper text-info [&_svg]:size-5"><Globe2 /></span><div><Text as="h2" variant="title">{current.name}</Text><Text variant="caption">{current.revoked_at ? `Revoked ${fullTime(current.revoked_at)}` : `Paired ${fullTime(current.paired_at)} · Last seen ${relativeTime(current.last_seen_at)}`}</Text></div></Stack><Badge size="sm" tone={current.revoked_at ? "danger" : openIssues.length ? "warning" : "success"} icon={current.revoked_at ? <AlertTriangle /> : <ShieldCheck />}>{current.revoked_at ? "Revoked" : openIssues.length ? "Needs attention" : "Paired"}</Badge></Stack>
            <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4"><Diagnostic label="Revision" value={current.revision?.toLocaleString() ?? "Unavailable"} /><Diagnostic label="Tracked nodes" value={current.tracked_nodes?.toLocaleString() ?? "Unavailable"} /><Diagnostic label="Pending changes" value={current.pending_changes?.toLocaleString() ?? "Unavailable"} /><Diagnostic label="Generation" value={current.generation ?? "Unavailable"} /></dl>
            {current.last_error ? <Alert tone="warning" className="mt-4" title="Last safe diagnostic"><Text as="span">{current.last_error}</Text>. This is not a sign-out or an instruction to discard Keeper data.</Alert> : null}
          </CardContent></Card>
          <Card><CardContent className="p-5"><Stack gap="md"><div><Text as="h2" variant="heading">Selected Chrome roots</Text><Text variant="caption">Only selected roots are mirrored. Disabling one keeps existing Keeper rows and mappings.</Text></div>
            {roots.length ? <Stack gap="sm">{roots.map((root, index) => <div key={root.chrome_id} className="flex min-h-12 items-center gap-3 rounded-md border border-outline p-3"><Switch checked={root.enabled} disabled={busy || !!current.revoked_at} onCheckedChange={(enabled) => setRoots((old) => old.map((r, i) => i === index ? { ...r, enabled } : r))} aria-label={`Sync ${root.path}`} /><div className="min-w-0 flex-1"><Text type="body-bold">{root.path}</Text><Text>Chrome id {root.chrome_id}</Text></div><Badge size="sm">{root.enabled ? "Selected" : "Paused"}</Badge></div>)}</Stack> : <Text variant="muted">No selected-root rows are available for this profile.</Text>}
            <Alert tone="warning" title="Snapshot before reconciliation">Changing roots starts a new generation. A downloadable selected-root backup must succeed before potentially destructive reconciliation.</Alert>
            <Button loading={busy} disabled={!!current.revoked_at} onClick={() => void saveRoots()}><CloudCog /> Save roots & reconcile</Button>
          </Stack></CardContent></Card>
          <section aria-labelledby="issues-heading"><Stack direction="row" align="center" justify="between" className="mb-3"><div><Text as="h2" id="issues-heading" variant="heading">Open issues</Text><Text variant="caption">Failures pause dependent work without advancing the safe cursor.</Text></div><Badge size="sm" tone={openIssues.length ? "warning" : "success"}>{openIssues.length} open</Badge></Stack>
            {openIssues.length ? <Stack gap="sm">{openIssues.map((item) => <Card key={item.id}><CardContent className="p-4"><Stack direction="row" align="start" gap="md"><AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" /><div className="min-w-0 flex-1"><Stack direction="row" gap="xs" wrap><Badge size="sm" tone="warning">{item.kind.replaceAll("_", " ")}</Badge><Badge size="sm">{item.code}</Badge></Stack><Text className="mt-2 leading-6">{item.details}</Text><Text variant="tiny" className="mt-2">Created {fullTime(item.created_at)}{item.row_id ? ` · Keeper row ${item.row_id}` : ""}</Text></div><Button variant="outline" size="sm" onClick={() => { setIssue(item); setChoice(item.kind === "conflict" ? "keep_keeper" : "retry"); setError(""); }}>Review</Button></Stack></CardContent></Card>)}</Stack> : <Card><CardContent className="flex items-center gap-3"><Check className="size-5 text-success" /><Text variant="muted">No open issues for this profile.</Text></CardContent></Card>}
          </section>
          <Card><CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><Text variant="heading">Revoke browser access</Text><Text variant="caption">Revokes this installation’s hub credential and marks the profile revoked. Private Keeper content stays intact.</Text></div><Button variant="outlineDanger" disabled={!!current.revoked_at} onClick={() => setRevoking(true)}><Trash2 /> Revoke profile</Button></CardContent></Card>
        </Stack> : <Card><CardContent className="p-8 text-center"><Globe2 className="mx-auto mb-3 size-8 text-ink-muted" /><Text variant="heading">Pair Chrome to begin selected-root sync</Text><Text variant="caption" className="mt-2">The browser and app use separate credentials. Approval happens through the normal hub flow.</Text></CardContent></Card>}
      </div>}
      {issue ? <FormDialog open onOpenChange={(open) => !open && !busy && setIssue(null)} title="Resolve browser issue" description={`${issue.kind.replaceAll("_", " ")} · ${issue.code}`} size="xl" submitLabel="Apply chosen resolution" submitVariant={["keep_keeper", "keep_chrome"].includes(choice) ? "danger" : "primary"} busy={busy} error={error} onSubmit={() => void resolve()}>
        {issue.kind === "conflict" && issue.keeper_version && issue.chrome_version ? <KeeperConflictComparison keeper={{ label: "Keeper version", title: issue.keeper_version.title, url: issue.keeper_version.url, location: issue.keeper_version.folder, note: issue.keeper_version.note, updated: fullTime(issue.keeper_version.updated_at) }} chrome={{ label: "Chrome version", title: issue.chrome_version.title, url: issue.chrome_version.url, location: issue.chrome_version.folder, note: issue.chrome_version.note, updated: fullTime(issue.chrome_version.updated_at) }} /> : <Alert tone="info" title="No retained conflict pair is available">Only retry or dismiss is offered. Keeper will require full reconciliation rather than guessing a destructive version.</Alert>}
        <Field label="Resolution"><Select value={choice} onValueChange={setChoice} options={[...(issue.keeper_version && issue.chrome_version ? [{ value: "keep_keeper", label: "Keep Keeper version · update Chrome" }, { value: "keep_chrome", label: "Keep Chrome version · update Keeper" }, { value: "keep_both", label: "Keep both · create fresh identities" }] : []), { value: "retry", label: "Retry after reconciliation" }, { value: "dismiss", label: "Dismiss · leave both versions untouched" }]} /></Field>
        {choice === "dismiss" ? <Alert tone="warning">Dismissal records your choice; it never silently discards either retained version.</Alert> : null}
      </FormDialog> : null}
      {revoking && current ? <FormDialog open onOpenChange={(open) => !open && !busy && setRevoking(false)} title={`Revoke ${current.name}?`} description="The browser will need a new limited pairing before it can sync again." submitLabel="Revoke profile" submitVariant="danger" busy={busy} error={error} onSubmit={() => void revoke()}><Alert tone="warning" icon title="Keeper data is not deleted">Bookmarks, folders, mappings needed for recovery, and other profiles remain available.</Alert></FormDialog> : null}
      {pairing ? <FormDialog open onOpenChange={(open) => !open && setPairing(false)} title="Pair a Chrome profile" description="This approval must start in the TwoDB hub’s limited-device flow." submitLabel="Open pairing help" hideSubmit onSubmit={() => {}}><Alert tone="info" icon title="No fake pairing code">The Keeper web UI does not generate a bearer token or claim a browser is paired. Install the Keeper extension, start its limited pairing request, then approve the named device in the hub. The extension calls keeper.profile.register with the authenticated credential id.</Alert><Button type="button" variant="outline" onClick={() => { setPairing(false); navigate("/settings"); }}><Link2 /> Connection & settings</Button></FormDialog> : null}
    </Page>
  );
}
function Diagnostic({ label, value }: { label: string; value: string }) { return <div className="rounded-md border border-outline bg-paper p-3"><Text variant="tiny">{label}</Text><Text as="div" type="body-bold" className="mt-1 truncate" title={value}>{value}</Text></div>; }

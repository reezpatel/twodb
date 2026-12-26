import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, CopyField, EmptyState, Field, FormDialog, Grid, Meter, Section, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, Textarea } from "@twodb/blocks";
import { messageOf, newId } from "@twodb/app-kit";
import { CheckCircle2, Download, ExternalLink, GitBranch, LoaderCircle, RefreshCw, RotateCcw, Rocket } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { usePublish } from "../context.tsx";
import { useChannels, useRelease, useRefresh } from "../hooks.ts";
import { bytes, date, withQuery } from "../presentation.ts";
import { ConfirmDialog, MetricGrid, PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { Loading, Problem, SourceBadge, StatusBadge } from "../parts/Status.tsx";
import type { ChannelId, ReleaseDetails } from "../types.ts";
import type { SiteScreenProps } from "./props.ts";

const PAGE_LABEL = "Release details";

export function ReleaseDetailsPage({ ref, siteQuery }: SiteScreenProps) {
  const id = useParams().release;
  const [params] = useSearchParams();
  const release = useRelease(ref, id, params.get("file") ?? undefined);
  const channels = useChannels(ref);
  if (!release.data) return release.error ? <Problem error={release.error} retry={() => void release.refetch()} /> : <Loading label="Opening immutable release…" />;
  return <ReleaseBody details={release.data} ref={ref} siteQuery={siteQuery} channels={channels.data ?? []} onChanged={() => void release.refetch()} />;
}

function ReleaseBody({ details, ref, siteQuery, channels, onChanged }: { details: ReleaseDetails; ref: SiteScreenProps["ref"]; siteQuery: SiteScreenProps["siteQuery"]; channels: SiteScreenProps["siteQuery"]["data"] extends infer T ? T extends { channels: infer C } ? C : never : never; onChanged: () => void }) {
  const { client, host } = usePublish();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const refresh = useRefresh();
  const [dialog, setDialog] = useState<"promote" | "rollback" | "manifest" | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<unknown>();
  const [manifest, setManifest] = useState<string>();
  const item = details.release;
  const live = channels.find((c) => c.kind === "live");
  const isLive = live?.release_id === item.id;
  const promote = async (rollback: boolean) => {
    const channel = channels.find((c) => c.id === target);
    if (!channel) return;
    setBusy(true); setError(undefined);
    try {
      await (rollback ? client.channels.rollback : client.channels.promote)({ ...ref, channel: channel.id as ChannelId, release: item.id, expected_revision: channel.revision, operation_id: newId() });
      await Promise.all([refresh(), onChanged()]); setDialog(null);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const download = async () => {
    setBusy(true); setError(undefined);
    try {
      const result = await client.releases.manifest(ref, item.id);
      if (result.download_url) host.openFile(result.download_url);
      else {
        const json = JSON.stringify({ version: 1, manifest_hash: result.manifest_hash, files: result.files }, null, 2);
        setManifest(json); setDialog("manifest");
      }
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError(undefined);
    try { await client.releases.delete({ ...ref, release: item.id, expected_created_at: item.created_at, expected_manifest_hash: item.manifest_hash }); setDeleting(false); await refresh(); navigate(withQuery("..", { space: ref.space }), { relative: "path" }); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const retry = async () => {
    setBusy(true); setError(undefined);
    try { await client.releases.retryPrepare({ ...ref, release: item.id, operation_id: newId() }); onChanged(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const readyTargets = channels.filter((c) => c.kind === "live" || !c.expires_at || c.expires_at > Date.now());
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader eyebrow={<Text variant="hint">{siteQuery.data?.site.name} / Releases</Text>} title={`Release #${item.number}`} description={`Created ${date(item.created_at)} by ${item.created_by_name}${item.api_key_name ? ` using ${item.api_key_name}` : ""}`} actions={<Stack direction="row" gap="sm" wrap><Button variant="secondary" onClick={() => void download()} disabled={busy}><Download /> Manifest</Button>{!details.channels.length && !item.retention.keep ? <Button variant="outlineDanger" onClick={() => setDeleting(true)} disabled={busy}>Delete</Button> : null}{item.status === "failed" ? <Button onClick={() => void retry()} disabled={busy}><RefreshCw /> Retry preparation</Button> : null}{item.status === "ready" && !isLive ? <Button onClick={() => { setTarget(live?.id ?? readyTargets[0]?.id ?? ""); setDialog("promote"); }}><Rocket /> Promote</Button> : null}</Stack>} />
      {error ? <Alert tone="danger" icon>{messageOf(error)} Reload the release and destination before retrying a revision conflict.</Alert> : null}
      {item.status === "failed" ? <Alert tone="danger" icon title="Preparation failed; no public channel changed">{item.last_error}</Alert> : item.status === "preparing" ? <Alert tone="warning" icon title="This release is not public">Preparation and precompression are still running. Only a ready release can be promoted.</Alert> : isLive ? <Alert tone="success" icon title="Currently live">The built-in live address and active custom domains serve this immutable snapshot.</Alert> : null}
      <MetricGrid><Info label="State" value={<StatusBadge status={item.status} />} /><Info label="Source" value={<SourceBadge source={item.source} />} /><Info label="Files" value={`${item.file_count.toLocaleString()} · ${bytes(item.original_bytes)}`} /><Info label="Ready" value={item.ready_at ? date(item.ready_at) : "Not yet"} /></MetricGrid>
      {item.status === "preparing" ? <Meter label="Files prepared" part={details.prepare_progress} value={`${item.prepared_files} / ${item.file_count}`} hint="Includes validated identity objects and compression variants." /> : null}
      <Grid columns="split" gap="lg">
        <Card className="min-w-0"><CardHeader><CardTitle>Immutable identity</CardTitle></CardHeader><CardContent><Stack gap="md"><Info label="Manifest SHA-256" value={<CopyField label="Manifest hash" value={item.manifest_hash} />} /><Info label="Configuration SHA-256" value={<CopyField label="Configuration hash" value={item.config_hash} />} /><Info label="Message" value={item.message || "No deployment message"} /><Info label="Compressed variants" value={`Gzip ${bytes(item.gzip_bytes)} · Brotli ${bytes(item.brotli_bytes)}`} />{item.source_release_id ? <Info label="Configuration source" value={`Cloned from release ${item.source_release_id}`} /> : null}</Stack></CardContent></Card>
        <Card className="min-w-0"><CardHeader><CardTitle>Channels using this release</CardTitle></CardHeader><CardContent><Stack gap="md">{details.channels.length ? details.channels.map((channel) => <Stack key={channel.id} direction="row" justify="between" align="center"><Stack gap="xs"><Text>{channel.name === "live" ? "Live" : channel.name}</Text><Text variant="hint">{channel.hostname}</Text></Stack><a href={channel.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${channel.name}`}><ExternalLink /></a></Stack>) : <EmptyState size="sm" icon={<GitBranch />} title="No channel points here" description="This ready snapshot can be promoted without copying its files." />}{item.status === "ready" && live && !isLive ? <Button variant="outlineDanger" onClick={() => { setTarget(live.id); setDialog("rollback"); }}><RotateCcw /> Roll back live to #{item.number}</Button> : null}</Stack></CardContent></Card>
      </Grid>
      <Section title="File manifest" description="Inspection only. Paths, original hashes and media types are immutable once ready."><Card className="min-w-0"><CardContent className="min-w-0"><Table><caption className="sr-only">Immutable files in this release</caption><TableHeader><TableRow><TableHead>Path</TableHead><TableHead>Media type</TableHead><TableHead>Original</TableHead><TableHead>Gzip / Brotli</TableHead><TableHead>Prepared</TableHead></TableRow></TableHeader><TableBody>{details.files.items.map((file) => <TableRow key={file.path}><TableCell><span title={`${file.path}\n${file.sha256}`} className="font-mono text-xs">{file.path}</span></TableCell><TableCell>{file.content_type}</TableCell><TableCell>{bytes(file.size)}</TableCell><TableCell>{file.gzip_size === null ? "—" : bytes(file.gzip_size)} / {file.brotli_size === null ? "—" : bytes(file.brotli_size)}</TableCell><TableCell>{file.compression_done ? <Badge tone="success" size="sm" icon={<CheckCircle2 />}>Done</Badge> : <Badge tone="warning" size="sm" icon={<LoaderCircle />}>Pending</Badge>}</TableCell></TableRow>)}</TableBody></Table>{!details.files.items.length ? <EmptyState size="sm" title="No files in this page" description="The release manifest is empty or this page is outside its retained bounds." /> : null}{details.files.next || params.get("file") ? <Stack direction="row" justify="end" gap="sm"><Button variant="secondary" size="sm" disabled={!params.get("file")} onClick={() => setParams(withQuery(params.toString(), { file: null }), { replace: true })}>First files</Button><Button variant="secondary" size="sm" disabled={!details.files.next} onClick={() => setParams(withQuery(params.toString(), { file: details.files.next }), { replace: true })}>Next files</Button></Stack> : null}</CardContent></Card></Section>
      <Section title="Configuration snapshot" description="Read-only JSON. Edit the shared draft from Configuration, then apply it as a new release."><Card><CardContent><Textarea aria-label="Immutable release configuration" readOnly value={JSON.stringify(item.config, null, 2)} font="mono" height="lg" resize="y" /></CardContent></Card></Section>
    {dialog === "promote" || dialog === "rollback" ? <ConfirmDialog open onOpenChange={(open) => !open && setDialog(null)} title={dialog === "rollback" ? `Roll back live to release #${item.number}?` : `Promote release #${item.number}?`} description={dialog === "rollback" ? `Live will move from #${live?.release_number ?? "none"} to #${item.number}. The target's historical configuration is restored too.` : "Only the selected channel pointer changes. Files are not copied."} confirmLabel={dialog === "rollback" ? "Roll back live" : "Promote ready release"} busy={busy} confirmDisabled={!target} onConfirm={() => void promote(dialog === "rollback")}>
      <Field label="Destination channel"><Select value={target} onValueChange={setTarget} options={readyTargets.map((channel) => ({ value: channel.id, label: channel.kind === "live" ? `Live · ${channel.hostname}` : `${channel.name} · ${channel.hostname}` }))} /></Field><Alert tone="warning" icon>If another member moved this channel, Publish returns a conflict instead of overwriting their change. Refresh and explicitly retry.</Alert>
    </ConfirmDialog> : null}
    {deleting ? <ConfirmDialog open onOpenChange={setDeleting} title={`Delete release #${item.number}?`} description="No channel targets this release and no keep rule protects it. Publish will mark it for retention cleanup; immutable files shared by other releases are not deleted." confirmLabel="Delete release" danger busy={busy} onConfirm={() => void remove()}><Alert tone="warning" icon>Retention cleanup is durable. This action does not change Live or any preview.</Alert></ConfirmDialog> : null}
    {dialog === "manifest" ? <FormDialog open onOpenChange={(open) => !open && setDialog(null)} title="Canonical release manifest" description="Management inspection only; this is not a public anonymous release endpoint." size="lg" submitLabel="Download JSON" onSubmit={() => { if (!manifest) return; const url = URL.createObjectURL(new Blob([manifest], { type: "application/json" })); const a = document.createElement("a"); a.href = url; a.download = `release-${item.number}-manifest.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }}><Textarea value={manifest ?? ""} readOnly font="mono" height="lg" aria-label="Canonical manifest JSON" /></FormDialog> : null}
  </PublishPage>;
}

function Info({ label, value }: { label: string; value: React.ReactNode }) { return <Stack gap="xs"><Text variant="hint">{label}</Text><Text as="div">{value}</Text></Stack>; }

import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Field, FormDialog, Input, Select, Stack, Text } from "@twodb/blocks";
import { messageOf, newId } from "@twodb/app-kit";
import { Clock3, ExternalLink, GitBranch, Globe2, Plus, Rocket, Trash2 } from "lucide-react";
import { useState } from "react";
import { usePublish } from "../context.tsx";
import { useChannels, useReleases, useRefresh } from "../hooks.ts";
import { date, expiryLabel } from "../presentation.ts";
import { ConfirmDialog, CopyButton, PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { Loading, Problem } from "../parts/Status.tsx";
import type { ChannelInfo } from "../types.ts";
import type { SiteScreenProps } from "./props.ts";

const PAGE_LABEL = "Channels and previews";

export function ChannelsPage({ ref }: SiteScreenProps) {
  const { client, host } = usePublish();
  const channels = useChannels(ref);
  const releases = useReleases(ref, "ready");
  const refresh = useRefresh();
  const [creating, setCreating] = useState(false);
  const [extending, setExtending] = useState<ChannelInfo>();
  const [promoting, setPromoting] = useState<ChannelInfo>();
  const [deleting, setDeleting] = useState<ChannelInfo>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const changed = async () => { await Promise.all([channels.refetch(), refresh()]); };
  if (!channels.data) return channels.error ? <Problem error={channels.error} retry={() => void channels.refetch()} /> : <Loading label="Loading live and preview channels…" />;
  const live = channels.data.find((c) => c.kind === "live");
  const previews = channels.data.filter((c) => c.kind === "preview");
  const remove = async () => {
    if (!deleting) return;
    setBusy(true); setError(undefined);
    try { await client.channels.delete({ ...ref, channel: deleting.id, expected_revision: deleting.revision }); await changed(); setDeleting(undefined); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader title="Live & public previews" description="Live is permanent. Every preview is public to anyone with its URL and has a required expiry; custom domains always serve Live." actions={<Button onClick={() => setCreating(true)}><Plus /> Create preview</Button>} />
      {error ? <Alert tone="danger" icon>{messageOf(error)}</Alert> : null}
      <Alert tone="info" icon>Promotion is atomic and revision-checked. An expired preview enters its 24-hour retention grace; Live is never changed by preview cleanup.</Alert>
      {live ? <Card className="min-w-0"><CardHeader><Stack direction="row" justify="between" align="center"><CardTitle>Live</CardTitle><Badge tone="success" size="sm">Permanent</Badge></Stack></CardHeader><CardContent><Stack gap="lg"><Stack direction="row" justify="between" align="center" wrap gap="md"><Stack gap="xs"><Text>{live.hostname}</Text><Text variant="hint">{live.release_number ? `Release #${live.release_number}` : "No release yet"} · Updated {date(live.updated_at)}</Text></Stack><Stack direction="row" gap="sm"><CopyButton value={live.url} label="Copy URL" /><Button variant="secondary" size="sm" disabled={!live.release_id} onClick={() => host.openPage(live.url)}><ExternalLink /> Open</Button><Button size="sm" disabled={!releases.data?.items.length} onClick={() => setPromoting(live)}><Rocket /> Promote</Button></Stack></Stack></Stack></CardContent></Card> : null}
      <Stack gap="md"><Stack direction="row" justify="between" align="center"><Text variant="heading">Expiring previews</Text><Badge size="sm">{previews.length}</Badge></Stack>
      {previews.length ? previews.map((channel) => {
        const expired = !!channel.expires_at && channel.expires_at <= Date.now();
        const soon = !!channel.expires_at && channel.expires_at > Date.now() && channel.expires_at - Date.now() < 2 * 86_400_000;
        return <Card key={channel.id}><CardContent><Stack gap="md"><Stack direction="row" justify="between" align="start" wrap gap="md"><Stack gap="xs"><Stack direction="row" gap="sm" align="center"><GitBranch /><Text variant="heading">{channel.name}</Text><Badge tone={expired ? "danger" : soon ? "warning" : "neutral"} size="sm" icon={<Clock3 />}>{expiryLabel(channel.expires_at)}</Badge></Stack><Text variant="hint">Created by {channel.created_by_name} · {date(channel.created_at)}</Text></Stack><Stack direction="row" gap="sm" wrap><CopyButton value={channel.url} /><Button variant="secondary" size="sm" disabled={!channel.release_id || expired} onClick={() => host.openPage(channel.url)}><ExternalLink /> Open</Button></Stack></Stack><Stack direction="row" justify="between" align="center" wrap gap="md"><Stack gap="xs"><Text>{channel.release_number ? `Release #${channel.release_number}` : "No release promoted"}</Text><Text variant="hint" wrap="anywhere">{channel.hostname}</Text></Stack><Stack direction="row" gap="sm" wrap><Button variant="secondary" size="sm" aria-label={`Change expiry for ${channel.name}`} onClick={() => setExtending(channel)}>Change expiry</Button><Button size="sm" onClick={() => setPromoting(channel)} disabled={expired && !channel.release_id}><Rocket /> Promote</Button><Button variant="ghost" size="sm" aria-label={`Delete preview ${channel.name}`} onClick={() => setDeleting(channel)}><Trash2 /> Delete</Button></Stack></Stack></Stack></CardContent></Card>;
      }) : <EmptyState size="md" icon={<Globe2 />} title="No preview channels" description="Create a named public URL for design review or stakeholder testing. It starts empty until a ready release is promoted." action={<Button onClick={() => setCreating(true)}><Plus /> Create preview</Button>} />}
      </Stack>
    {creating ? <PreviewDialog ref={ref} onClose={() => setCreating(false)} onCreated={async () => { await changed(); setCreating(false); }} /> : null}
    {extending ? <ExpiryDialog channel={extending} ref={ref} onClose={() => setExtending(undefined)} onChanged={async () => { await changed(); setExtending(undefined); }} /> : null}
    {promoting ? <PromoteDialog channel={promoting} ref={ref} releases={releases.data?.items ?? []} onClose={() => setPromoting(undefined)} onChanged={async () => { await changed(); setPromoting(undefined); }} /> : null}
    {deleting ? <ConfirmDialog open onOpenChange={(open) => !open && setDeleting(undefined)} title={`Delete preview “${deleting.name}”?`} description="Its public URL and global hostname claim are removed immediately. The release and Live channel are not deleted." confirmLabel="Delete preview" danger busy={busy} onConfirm={() => void remove()}><Alert tone="danger" icon>Anyone using {deleting.hostname} will lose access. This does not affect {live?.hostname}.</Alert></ConfirmDialog> : null}
  </PublishPage>;
}

function PreviewDialog({ ref, onClose, onCreated }: { ref: SiteScreenProps["ref"]; onClose: () => void; onCreated: () => void }) {
  const { client } = usePublish();
  const [name, setName] = useState("design-review");
  const [days, setDays] = useState("7");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async () => { setBusy(true); setError(undefined); try { await client.channels.create({ ...ref, name, expires_at: Date.now() + Number(days) * 86_400_000, operation_id: newId() }); onCreated(); } catch (e) { setError(e); } finally { setBusy(false); } };
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title="Create a public preview" description="Anyone with the generated URL can view it. Names and built-in hostnames cannot be changed later." submitLabel="Create preview" busy={busy} submitDisabled={!name} onSubmit={() => void submit()} error={error ? messageOf(error) : undefined}><Field label="Preview name" hint="Lowercase letters, numbers and hyphens. “live” is reserved."><Input value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} /></Field><Field label="Required expiry" hint="One hour to 30 days. Expiry starts a 24-hour retention grace; Live is unaffected."><Select value={days} onValueChange={setDays} options={[{ value: "1/24", label: "1 hour" }, { value: "1", label: "1 day" }, { value: "7", label: "7 days (default)" }, { value: "30", label: "30 days" }]} /></Field><Alert tone="warning" icon>This is a public preview, not an authenticated management link.</Alert></FormDialog>;
}

function ExpiryDialog({ channel, ref, onClose, onChanged }: { channel: ChannelInfo; ref: SiteScreenProps["ref"]; onClose: () => void; onChanged: () => void }) {
  const { client } = usePublish();
  const [days, setDays] = useState("7");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async () => { setBusy(true); setError(undefined); try { await client.channels.update({ ...ref, channel: channel.id, expires_at: Date.now() + Number(days) * 86_400_000, expected_revision: channel.revision }); onChanged(); } catch (e) { setError(e); } finally { setBusy(false); } };
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title={`Change expiry · ${channel.name}`} description="The preview expiry and its 24-hour grace are recomputed atomically. The URL and name stay the same." submitLabel="Update expiry" busy={busy} onSubmit={() => void submit()} error={error ? messageOf(error) : undefined}><Field label="Expires from now"><Select value={days} onValueChange={setDays} options={[{ value: "1/24", label: "1 hour" }, { value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }]} /></Field></FormDialog>;
}

function PromoteDialog({ channel, ref, releases, onClose, onChanged }: { channel: ChannelInfo; ref: SiteScreenProps["ref"]; releases: NonNullable<ReturnType<typeof useReleases>["data"]>["items"]; onClose: () => void; onChanged: () => void }) {
  const { client } = usePublish();
  const [release, setRelease] = useState(releases[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async () => { setBusy(true); setError(undefined); try { await client.channels.promote({ ...ref, channel: channel.id, release, expected_revision: channel.revision, operation_id: newId() }); onChanged(); } catch (e) { setError(e); } finally { setBusy(false); } };
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title={`Promote to ${channel.kind === "live" ? "Live" : channel.name}`} description={`The pointer at ${channel.hostname} changes atomically. No files are copied.`} submitLabel="Promote ready release" busy={busy} submitDisabled={!release} onSubmit={() => void submit()} error={error ? messageOf(error) : undefined}><Field label="Ready release"><Select value={release} onValueChange={setRelease} options={releases.map((r) => ({ value: r.id, label: `#${r.number} · ${r.message || r.source}`, description: date(r.created_at) }))} /></Field><Alert tone="warning" icon>Revision {channel.revision} will be checked. A concurrent change requires refresh and explicit confirmation.</Alert></FormDialog>;
}

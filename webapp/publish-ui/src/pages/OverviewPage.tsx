import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, CardContent, EmptyState, Field, FormDialog, Grid, Input, Section, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text } from "@twodb/blocks";
import { messageOf, newId } from "@twodb/app-kit";
import { FolderOpen, Globe2, HardDrive, Plus, Search, Server, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { usePublish } from "../context.tsx";
import { useRefresh } from "../hooks.ts";
import { bytes, number, relativeTime, slugify } from "../presentation.ts";
import { Metric, MetricGrid, PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { ExternalLink, LoadingBlock, Problem, SourceBadge, StatusBadge } from "../parts/Status.tsx";
import type { SiteDetails, SiteListItem } from "../types.ts";

const PAGE_LABEL = "Websites";

export function OverviewPage() {
  const { client, spaces } = usePublish();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const health = params.get("health") ?? "";
  const space = params.get("space") ?? "";
  const sort = params.get("sort") ?? "name";
  const [creating, setCreating] = useState(false);
  const selectedSpaces = spaces.map((space) => space.id).join(",");
  const sites = useQuery({ queryKey: ["publish", "sites", selectedSpaces, query, status, health, space], queryFn: () => client.sites.list({ text: query || undefined, status: status as "active" | "disabled" | undefined || undefined, health: health as "failed" | "domain_problem" | undefined || undefined, space: space || undefined, limit: 200 }) });
  const navigate = useNavigate();
  const set = (key: string, value: string) => setParams((old) => { const next = new URLSearchParams(old); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const selection = useMemo(() => (sites.data?.items ?? []).filter((item) => !space || item.site.space === space), [sites.data, space]);
  const sorted = useMemo(() => [...(sites.data?.items ?? [])].sort((a, b) => sort === "egress" ? b.month_egress_bytes - a.month_egress_bytes : sort === "deploy" ? (b.last_release?.created_at ?? 0) - (a.last_release?.created_at ?? 0) : a.site.name.localeCompare(b.site.name)), [sites.data, sort]);
  const groups = spaces.map((s) => ({ space: s, sites: sorted.filter((item) => item.site.space === s.id) })).filter((g) => !space || g.space.id === space);
  const filtered = query || status || health || space;
  const hasServerFilter = Boolean(query || status || health);
  if (!sites.data && sites.error) return <Problem error={sites.error} retry={() => void sites.refetch()} />;
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader title="Your websites, beautifully served" description="Finished static builds become immutable, public releases. Every site belongs to one space; this overview spans your current selection." actions={<Button onClick={() => setCreating(true)} disabled={!spaces.length}><Plus /> New site</Button>} />
      <MetricGrid>
        <Metric label="Sites in selection" value={number(selection.length)} hint={`${spaces.length} ${spaces.length === 1 ? "space" : "spaces"} selected`} icon={<Globe2 />} />
        <Metric label="Active / disabled" value={`${selection.filter((s) => s.site.status === "active").length} / ${selection.filter((s) => s.site.status !== "active").length}`} hint="Routing state, not release readiness" icon={<Server />} />
        <Metric label="Needs attention" value={number(selection.filter((s) => s.failed_deploys || s.domain_problem).length)} hint="Failed deploys and domain issues" icon={<TriangleAlert />} />
        <Metric label="Current storage" value={bytes(selection.reduce((sum, s) => sum + s.storage_bytes, 0))} hint={`${bytes(selection.reduce((sum, s) => sum + s.month_egress_bytes, 0))} egress this month`} icon={<HardDrive />} />
      </MetricGrid>
      <Card><CardContent><Grid columns={1} gap="md" align="start" className="sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Search sites"><Input value={query} onChange={(e) => set("q", e.target.value)} placeholder="Name or hostname" startIcon={<Search />} /></Field>
        <Field label="Space"><Select value={space} onValueChange={(v) => set("space", v)} options={[{ value: "", label: "All selected spaces" }, ...spaces.map((s) => ({ value: s.id, label: s.name }))]} /></Field>
        <Field label="Status & health"><Select value={health || status} onValueChange={(v) => { setParams((old) => { const next = new URLSearchParams(old); next.delete("status"); next.delete("health"); if (v === "failed" || v === "domain_problem") next.set("health", v); else if (v) next.set("status", v); return next; }, { replace: true }); }} options={[{ value: "", label: "All sites" }, { value: "active", label: "Active" }, { value: "disabled", label: "Disabled" }, { value: "failed", label: "Failed deploy" }, { value: "domain_problem", label: "Domain problem" }]} /></Field>
        <Field label="Sort by"><Select value={sort} onValueChange={(v) => set("sort", v)} options={[{ value: "name", label: "Name" }, { value: "deploy", label: "Last deployment" }, { value: "egress", label: "Monthly egress" }]} /></Field>
      </Grid></CardContent></Card>
      {!sites.data ? <LoadingBlock label="Loading selected spaces…" /> : !spaces.length ? <EmptyState icon={<FolderOpen />} title="No spaces selected" description="Select at least one space using the workspace controls above to see its sites." /> : !sorted.length ? <EmptyState icon={<Search />} title={filtered ? "No sites match these filters" : "Publish your first static build"} description={filtered ? "Try another name, hostname, space or health filter." : "Create a site in exactly one space, then choose a finished folder or ZIP to deploy."} action={filtered ? <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>Clear filters</Button> : <Button onClick={() => setCreating(true)}><Plus /> Create a site</Button>} /> : groups.map((group) => <Section key={group.space.id} title={group.space.name} description={hasServerFilter ? `${group.sites.length} matching ${group.sites.length === 1 ? "site" : "sites"}` : `${selection.filter((item) => item.site.space === group.space.id).length} ${selection.filter((item) => item.site.space === group.space.id).length === 1 ? "site" : "sites"} in this space`} actions={<Badge tone="neutral" size="sm">Selected space</Badge>}>
        {group.sites.length ? <Stack gap="md">{group.sites.map((item) => <SiteRowCard key={item.site.id} item={item} onOpen={() => navigate(`/sites/${item.site.id}?space=${encodeURIComponent(item.site.space)}`)} />)}</Stack> : <Card><CardContent><Text variant="muted">No matching sites in this space. The space stays visible so your selection is understandable.</Text></CardContent></Card>}
      </Section>)}
    {creating ? <NewSiteDialog onClose={() => setCreating(false)} onCreated={(site) => { setCreating(false); navigate(`/sites/${site.site.id}?space=${encodeURIComponent(site.site.space)}`); }} /> : null}
  </PublishPage>;
}

function SiteRowCard({ item, onOpen }: { item: SiteListItem; onOpen: () => void }) {
  return <Card><CardContent><Stack gap="md">
    <Stack direction="row" justify="between" align="start" wrap gap="md"><Stack gap="xs"><Button variant="link" align="start" onClick={onOpen}><Text variant="heading">{item.site.name}</Text></Button><Stack direction="row" gap="sm" wrap><StatusBadge status={item.site.status} />{item.failed_deploys ? <Badge tone="danger" size="sm">{item.failed_deploys} failed deploy</Badge> : null}{item.domain_problem ? <Badge tone="warning" size="sm">Domain attention</Badge> : null}</Stack></Stack><Button variant="secondary" size="sm" onClick={onOpen}>Manage site</Button></Stack>
    <div className="hidden md:block"><Table><caption className="sr-only">Website status and current usage</caption><TableHeader><TableRow><TableHead>Built-in address</TableHead><TableHead>Live release</TableHead><TableHead>Last deployment</TableHead><TableHead>Month egress</TableHead><TableHead>Storage</TableHead></TableRow></TableHeader><TableBody><TableRow><TableCell><ExternalLink href={`https://${item.site.default_hostname}`} label={`Open ${item.site.default_hostname}`}>{item.site.default_hostname}</ExternalLink></TableCell><TableCell>{item.live_release ? <Badge tone="success" size="sm">#{item.live_release.number} live</Badge> : <Text variant="muted">No release</Text>}</TableCell><TableCell>{item.last_release ? <Stack direction="row" gap="xs" align="center"><SourceBadge source={item.last_release.source} /><Text>{relativeTime(item.last_release.created_at)}</Text></Stack> : "Never"}</TableCell><TableCell>{bytes(item.month_egress_bytes)}</TableCell><TableCell>{bytes(item.storage_bytes)}</TableCell></TableRow></TableBody></Table></div>
    <div className="grid grid-cols-2 gap-3 md:hidden"><Text variant="hint">Address</Text><ExternalLink href={`https://${item.site.default_hostname}`}>{item.site.default_hostname}</ExternalLink><Text variant="hint">Live release</Text><Text>{item.live_release ? `#${item.live_release.number}` : "Not published"}</Text><Text variant="hint">Last deployment</Text><Text>{relativeTime(item.last_release?.created_at)}</Text><Text variant="hint">Month / storage</Text><Text>{bytes(item.month_egress_bytes)} / {bytes(item.storage_bytes)}</Text></div>
  </Stack></CardContent></Card>;
}

function NewSiteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (site: SiteDetails) => void }) {
  const { client, spaces } = usePublish();
  const refresh = useRefresh();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [space, setSpace] = useState(spaces[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async () => {
    setBusy(true); setError(undefined);
    try {
      const site = await client.sites.create({ name: name.trim(), slug: slug.trim() || undefined, space, operation_id: newId() });
      await refresh(); onCreated(site);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return <FormDialog open onOpenChange={(open) => !open && onClose()} title="Create a website" description="Choose one destination space. Its immutable built-in address is claimed globally; the URL serves only after a ready release is promoted to live." submitLabel="Create site" busy={busy} submitDisabled={!name.trim() || !space} onSubmit={() => void submit()} error={error ? messageOf(error) : undefined}>
    <Field label="Display name" hint="You can change this later without changing the public address."><Input autoFocus value={name} onChange={(e) => { setName(e.target.value); if (!slug) setSlug(slugify(e.target.value)); }} placeholder="Acme documentation" /></Field>
    <Field label="Built-in slug" hint={`Optional. Lowercase letters, numbers and hyphens: ${slug || "your-site"}.publish…`}><Input value={slug} onChange={(e) => setSlug(slugify(e.target.value))} placeholder="acme-docs" font="mono" /></Field>
    <Field label="Destination space" hint="Exactly one. Creating a site never duplicates it across the selected spaces."><Select value={space} onValueChange={setSpace} options={spaces.map((s) => ({ value: s.id, label: s.name }))} /></Field>
    <Alert tone="info" icon>Anyone can view the built-in address after the first live promotion. No Publish-specific deploy token is created.</Alert>
  </FormDialog>;
}

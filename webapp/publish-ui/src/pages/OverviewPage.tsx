import { useQuery } from "@tanstack/react-query";
import { Alert, Badge, Button, Card, CardContent, EmptyState, Field, Figure, Figures, FormDialog, Grid, Input, ItemCard, ItemCardAction, Section, Select, Stack, Text, Tile } from "@twodb/blocks";
import { messageOf, newId } from "@twodb/app-kit";
import { FolderOpen, Globe2, Plus, Rocket, Search, Server } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { usePublish } from "../context.tsx";
import { bytes, number, relativeTime, slugify } from "../presentation.ts";
import { PublishPage, PublishPageHeader } from "../parts/Common.tsx";
import { ExternalLink, LoadingBlock, Problem, StatusBadge } from "../parts/Status.tsx";
import type { SiteDetails, SiteListItem } from "../types.ts";

const PAGE_LABEL = "Websites";

export function OverviewPage() {
  const { client, spaces, base } = usePublish();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const health = params.get("health") ?? "";
  const space = params.get("space") ?? "";
  const sort = params.get("sort") ?? "name";
  const creating = params.get("create") === "1";
  const closeCreate = () => setParams((old) => { const next = new URLSearchParams(old); next.delete("create"); return next; }, { replace: true });
  const selectedSpaces = spaces.map((space) => space.id).join(",");
  const sites = useQuery({ queryKey: ["publish", "sites", selectedSpaces, query, status, health, space], queryFn: () => client.sites.list({ text: query || undefined, status: status as "active" | "disabled" | undefined || undefined, health: health as "failed" | "domain_problem" | undefined || undefined, space: space || undefined, limit: 200 }) });
  const navigate = useNavigate();
  const set = (key: string, value: string) => setParams((old) => { const next = new URLSearchParams(old); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const create = () => set("create", "1");
  const selection = useMemo(() => (sites.data?.items ?? []).filter((item) => !space || item.site.space === space), [sites.data, space]);
  const sorted = useMemo(() => [...(sites.data?.items ?? [])].sort((a, b) => sort === "egress" ? b.month_egress_bytes - a.month_egress_bytes : sort === "deploy" ? (b.last_release?.created_at ?? 0) - (a.last_release?.created_at ?? 0) : a.site.name.localeCompare(b.site.name)), [sites.data, sort]);
  const groups = spaces.map((s) => ({ space: s, sites: sorted.filter((item) => item.site.space === s.id) })).filter((g) => !space || g.space.id === space);
  const filtered = query || status || health || space;
  const hasServerFilter = Boolean(query || status || health);
  const newSite = <Button size="sm" onClick={create} disabled={!spaces.length}><Plus /> New site</Button>;
  if (!sites.data && sites.error) return <Problem error={sites.error} retry={() => void sites.refetch()} />;
  return <PublishPage label={PAGE_LABEL}>
    <PublishPageHeader title="Websites" description="Ship a folder. Get a fast, reliable home on the web." actions={newSite} />
    <Figures>
      <Figure label="Websites" value={number(selection.length)} hint={`${selection.filter((item) => item.site.status === "active").length} active · ${spaces.length} ${spaces.length === 1 ? "space" : "spaces"}`} />
      <Figure label="Deployments" value={number(selection.reduce((sum, item) => sum + item.release_count, 0))} hint="Across your selected spaces" />
      <Figure label="Bandwidth this month" value={bytes(selection.reduce((sum, item) => sum + item.month_egress_bytes, 0))} hint="Aggregate traffic only" />
      <Figure label="Needs attention" value={number(selection.filter((item) => item.failed_deploys || item.domain_problem).length)} hint="Failed deploys and domain issues" />
    </Figures>
    <Card><CardContent><Grid columns={1} gap="md" align="start" className="sm:grid-cols-2 xl:grid-cols-4">
      <Field label="Search sites"><Input value={query} onChange={(event) => set("q", event.target.value)} placeholder="Name or hostname" startIcon={<Search />} /></Field>
      <Field label="Space"><Select value={space} onValueChange={(value) => set("space", value)} options={[{ value: "", label: "All selected spaces" }, ...spaces.map((item) => ({ value: item.id, label: item.name }))]} /></Field>
      <Field label="Status & health"><Select value={health || status} onValueChange={(value) => { setParams((old) => { const next = new URLSearchParams(old); next.delete("status"); next.delete("health"); if (value === "failed" || value === "domain_problem") next.set("health", value); else if (value) next.set("status", value); return next; }, { replace: true }); }} options={[{ value: "", label: "All sites" }, { value: "active", label: "Active" }, { value: "disabled", label: "Disabled" }, { value: "failed", label: "Failed deploy" }, { value: "domain_problem", label: "Domain problem" }]} /></Field>
      <Field label="Sort by"><Select value={sort} onValueChange={(value) => set("sort", value)} options={[{ value: "name", label: "Name" }, { value: "deploy", label: "Last deployment" }, { value: "egress", label: "Monthly egress" }]} /></Field>
    </Grid></CardContent></Card>
    {!sites.data ? <LoadingBlock label="Loading selected spaces…" /> : !spaces.length ? <EmptyState icon={<FolderOpen />} title="No spaces in this workspace" description="Create a space in the workspace settings before creating a website." /> : !sorted.length ? <EmptyState icon={<Globe2 />} title={filtered ? "No websites match" : "Give your next idea a home"} description={filtered ? "Try another search or clear the filters." : "Choose a finished folder or ZIP. Publish takes care of releases, previews, compression, and serving."} action={filtered ? <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>Clear filters</Button> : newSite} /> : groups.map((group) => <Section key={group.space.id} title={group.space.name} description={hasServerFilter ? `${group.sites.length} matching ${group.sites.length === 1 ? "site" : "sites"}` : `${selection.filter((item) => item.site.space === group.space.id).length} ${selection.filter((item) => item.site.space === group.space.id).length === 1 ? "site" : "sites"} in this space`}>
      {group.sites.length ? <Grid columns="cards" gap="lg">{group.sites.map((item) => <SiteCard key={item.site.id} item={item} onOpen={() => navigate(`${base}/sites/${item.site.id}?space=${encodeURIComponent(item.site.space)}`)} />)}</Grid> : <Card><CardContent><Text variant="muted">No matching sites in this space. The space stays visible so your selection is understandable.</Text></CardContent></Card>}
    </Section>)}
    {creating ? <NewSiteDialog onClose={closeCreate} onCreated={(site) => { closeCreate(); navigate(`${base}/sites/${site.site.id}?space=${encodeURIComponent(site.site.space)}`); }} /> : null}
  </PublishPage>;
}

function SiteCard({ item, onOpen }: { item: SiteListItem; onOpen: () => void }) {
  const host = item.hosts.find((item) => item.kind === "custom" && item.active) ?? item.hosts.find((item) => item.kind === "live") ?? { hostname: item.site.default_hostname, url: `https://${item.site.default_hostname}` };
  return <ItemCard hatched media={<Tile name={item.site.name} icon={<Globe2 />} size="lg" />} title={item.site.name} href={host.url} onOpen={onOpen} description={host.hostname} badge={<StatusBadge status={item.site.status} />}>
    {item.domain_problem ? <Alert tone="warning" icon>A custom domain needs your attention.</Alert> : item.live_release ? <Stack gap="xs"><Stack direction="row" align="center" gap="sm"><Rocket className="size-4" /><Text type="body-bold">Release #{item.live_release.number}</Text><Badge tone="success" size="sm">Live</Badge></Stack><Text type="caption">Deployed {relativeTime(item.last_release?.created_at).toLowerCase()}</Text></Stack> : <Text variant="body-muted">Ready for its first deployment.</Text>}
    <ItemCardAction><Button size="sm" variant="secondary" onClick={onOpen}><Server /> Manage</Button><ExternalLink href={host.url} label={`Open ${item.site.name}`}>Open website</ExternalLink></ItemCardAction>
  </ItemCard>;
}

function NewSiteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (site: SiteDetails) => void }) {
  const { client, spaces } = usePublish();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [space, setSpace] = useState(spaces[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const suggested = slugify(name);
  const create = async () => {
    setBusy(true); setError(undefined);
    try { onCreated(await client.sites.create({ space: space as SiteDetails["site"]["space"], name: name.trim(), slug: slugify(slug) || suggested, operation_id: newId() })); }
    catch (e) { setError(e); } finally { setBusy(false); }
  };
  return <FormDialog open onOpenChange={onClose} title="Create a website" description="One home for every version of your static build." submitLabel="Create website" busy={busy} submitDisabled={!name.trim() || !space || !(slugify(slug) || suggested)} onSubmit={() => void create()} error={error ? messageOf(error) : undefined}>
    <Field label="Website name" hint="You can change this later."><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="My new website" /></Field>
    <Field label="Space" hint="Every website belongs to exactly one space."><Select value={space} onValueChange={setSpace} options={spaces.map((item) => ({ value: item.id, label: item.name }))} /></Field>
    <Field label="Built-in address" hint="Lowercase letters, numbers and dashes. This cannot be changed later."><Input value={slug} onChange={(event) => setSlug(event.target.value)} placeholder={suggested} font="mono" /></Field>
    <Alert tone="neutral" icon>Nothing goes public until you deploy and promote a release.</Alert>
  </FormDialog>;
}
